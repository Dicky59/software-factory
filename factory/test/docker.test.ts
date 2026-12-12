import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Exec, ExecRequest, ExecResult } from "../src/agent/exec.ts";
import {
  assertSafeMounts, buildDockerArgs, DockerVerifier, MOUNTED_DIRS, STEPS, tail, VerifierError,
} from "../src/verify/docker.ts";

const sandbox = mkdtempSync(path.join(tmpdir(), "factory-docker-"));
afterAll(() => rmSync(sandbox, { recursive: true, force: true }));

const copyDir = (name: string) => {
  const dir = path.join(sandbox, name);
  mkdirSync(path.join(dir, "app/src/lib"), { recursive: true });
  mkdirSync(path.join(dir, "app/test"), { recursive: true });
  return dir;
};

const flags = (args: string[]) => args.filter((arg) => arg.startsWith("-"));
const mountsOf = (args: string[]) => args.flatMap((arg, i) => (args[i - 1] === "--mount" ? [arg] : []));

describe("buildDockerArgs", () => {
  const dir = copyDir("argv");
  const args = buildDockerArgs({ name: "n", image: "img:1", copyDir: dir, command: ["pnpm", "--filter", "app", "lint"] });

  it("is exactly this argv", () => {
    expect(args).toEqual([
      "run", "--rm", "--name", "n",
      "--pull", "never",
      "--label", "factory-verify=1",
      "--network", "none",
      "--cap-drop", "ALL",
      "--security-opt", "no-new-privileges",
      "--pids-limit", "512", "--memory", "2g", "--memory-swap", "2g", "--cpus", "2",
      "--user", "node",
      "--mount", `type=bind,source=${path.join(dir, "app/src")},target=/work/app/src,readonly`,
      "--mount", `type=bind,source=${path.join(dir, "app/test")},target=/work/app/test,readonly`,
      "--workdir", "/work",
      "img:1", "pnpm", "--filter", "app", "lint",
    ]);
  });

  it("has no network", () => {
    expect(args[args.indexOf("--network") + 1]).toBe("none");
  });

  it("passes no environment variables to the container", () => {
    expect(args.filter((arg) => /^(-e|--env|--env-file|--env=.*|-e.+)$/.test(arg))).toEqual([]);
    expect(args.join(" ")).not.toMatch(/ANTHROPIC|GITHUB|TOKEN|SECRET|KEY/);
  });

  it("mounts exactly app/src and app/test, read-only, from the clean copy", () => {
    const mounts = mountsOf(args);
    expect(mounts).toHaveLength(2);
    for (const mount of mounts) expect(mount.endsWith(",readonly")).toBe(true);
    const sources = mounts.map((m) => /source=([^,]+)/.exec(m)![1]!);
    expect(sources).toEqual(MOUNTED_DIRS.map((d) => path.join(dir, d)));
    for (const source of sources) expect(source.startsWith(dir + path.sep)).toBe(true);
    expect(flags(args)).not.toEqual(expect.arrayContaining(["-v", "--volume", "--tmpfs", "--privileged", "--pid", "--cap-add", "--device"]));
  });

  it("mounts each directory whole, so nothing from the image survives under it", () => {
    for (const dir of MOUNTED_DIRS) {
      const matching = mountsOf(args).filter((m) => m.includes(`target=/work/${dir},`));
      expect(matching).toHaveLength(1);
      // A target below a mounted directory, or a file instead of a directory, would leave image files visible.
      expect(mountsOf(args).filter((m) => m.includes(`target=/work/${dir}/`))).toEqual([]);
    }
  });
});

describe("assertSafeMounts", () => {
  const dir = path.join(sandbox, "guard");
  const sources = [path.join(dir, "app/src"), path.join(dir, "app/test")];
  const repoRoot = path.resolve(sandbox, "..", "some-repo");

  it("accepts a private directory with sources inside it", () => {
    expect(() => assertSafeMounts(dir, sources, [repoRoot, homedir()])).not.toThrow();
  });

  it.each([
    ["the repo root", repoRoot, [repoRoot]],
    ["a parent of the repo root", path.dirname(repoRoot), [repoRoot]],
    ["the home directory", homedir(), [homedir()]],
    ["the filesystem root", path.parse(sandbox).root, [repoRoot, homedir()]],
    ["a parent of the home directory", path.dirname(homedir()), [homedir()]],
  ])("refuses to mount %s", (_name, bad, forbidden) => {
    expect(() => assertSafeMounts(bad, [path.join(bad, "app/src")], forbidden)).toThrow(VerifierError);
  });

  it("refuses a source outside the copy, including a look-alike sibling and a .. escape", () => {
    expect(() => assertSafeMounts(dir, [path.join(sandbox, "elsewhere")], [])).toThrow(/outside/);
    expect(() => assertSafeMounts(dir, [`${dir}-sibling/app/src`], [])).toThrow(/outside/);
    expect(() => assertSafeMounts(dir, [path.join(dir, "..", "x")], [])).toThrow(/outside/);
    expect(() => assertSafeMounts(dir, [dir], [])).toThrow(/outside/);
  });

  it("refuses characters that could add mount options", () => {
    const evil = path.join(sandbox, "a,source=");
    expect(() => assertSafeMounts(evil, [path.join(evil, "app/src")], [])).toThrow(/Unsafe/);
  });
});

describe("tail", () => {
  it("strips colour codes and keeps the end", () => {
    expect(tail("\u001b[31mFAIL\u001b[39m \u001b[2m8:46\u001b[22m")).toBe("FAIL 8:46");
    expect(tail("a".repeat(5000) + "END")).toHaveLength(4000);
    expect(tail("a".repeat(5000) + "END").endsWith("END")).toBe(true);
  });
});

describe("DockerVerifier", () => {
  const reply = (change: Partial<ExecResult> = {}): ExecResult => ({
    started: true, code: 0, stdout: "ok", stderr: "", timedOut: false, ...change,
  });
  const setup = (results: ExecResult[], dir = copyDir("verifier")) => {
    const queue = [...results];
    const exec = vi.fn<Exec>(async () => queue.shift() ?? reply());
    let n = 0;
    const verifier = new DockerVerifier({
      image: "img:1",
      repoRoot: path.join(sandbox, "some-repo"),
      exec,
      newName: () => `name-${++n}`,
      timeoutMs: 1000,
    });
    return { exec, verifier, dir };
  };
  const stepOf = (request: ExecRequest) => request.args.at(-1);

  it("runs lint, typecheck, test and build in separate containers", async () => {
    const { exec, verifier, dir } = setup([]);
    const result = await verifier.run(dir);
    expect(result.passed).toBe(true);
    expect(exec.mock.calls.map(([r]) => stepOf(r))).toEqual([...STEPS]);
    expect(new Set(exec.mock.calls.map(([r]) => r.args[r.args.indexOf("--name") + 1])).size).toBe(4);
    for (const [request] of exec.mock.calls) {
      expect(request.command).toEqual({ file: "docker", prefixArgs: [] });
      expect(request.args).toContain("none");
      expect(request.env).not.toHaveProperty("ANTHROPIC_API_KEY");
      expect(request.env).not.toHaveProperty("GITHUB_TOKEN");
    }
  });

  it("stops at the first failing step and keeps the end of its log", async () => {
    const { exec, verifier, dir } = setup([reply(), reply({ code: 1, stdout: "x".repeat(10_000) + "THE END" })]);
    const result = await verifier.run(dir);
    expect(result.passed).toBe(false);
    expect(result.steps.map((s) => [s.name, s.ok])).toEqual([["lint", true], ["typecheck", false]]);
    expect(result.steps[1]?.logTail.length).toBeLessThanOrEqual(4000);
    expect(result.steps[1]?.logTail.endsWith("THE END")).toBe(true);
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it("kills a container that times out and reports the step as failed", async () => {
    const { exec, verifier, dir } = setup([reply({ timedOut: true, code: null }), reply()]);
    const result = await verifier.run(dir);
    expect(result.passed).toBe(false);
    expect(result.steps[0]).toMatchObject({ name: "lint", ok: false });
    expect(exec.mock.calls[1]?.[0].args).toEqual(["kill", "name-1"]);
  });

  it("throws, not fails, when docker itself cannot run", async () => {
    await expect(setup([reply({ code: 125, stderr: "no such image" })]).verifier.run(copyDir("v125"))).rejects.toThrow(VerifierError);
    await expect(setup([reply({ started: false, code: null })]).verifier.run(copyDir("vnostart"))).rejects.toThrow(VerifierError);
  });

  it("creates an empty mount point when the patch deleted a whole directory", async () => {
    const dir = copyDir("deleted");
    rmSync(path.join(dir, "app/test"), { recursive: true });
    await setup([], dir).verifier.run(dir);
    expect(existsSync(path.join(dir, "app/test"))).toBe(true);
  });

  it("refuses a copy that is the repo root, without calling docker", async () => {
    const dir = copyDir("rootish");
    const exec = vi.fn<Exec>();
    const verifier = new DockerVerifier({ image: "i", repoRoot: dir, exec });
    await expect(verifier.run(dir)).rejects.toThrow(/Refusing to mount/);
    expect(exec).not.toHaveBeenCalled();
  });

  it("refuses a mount point that is a file", async () => {
    const dir = copyDir("file");
    rmSync(path.join(dir, "app/test"), { recursive: true });
    writeFileSync(path.join(dir, "app/test"), "x");
    await expect(setup([], dir).verifier.run(dir)).rejects.toThrow();
  });
});
