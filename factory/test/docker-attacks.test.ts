import { execFileSync } from "node:child_process";
import { chmodSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec as realExec, type Exec } from "../src/agent/exec.ts";
import {
  buildDockerArgs, dockerEnv, DockerVerifier, stripAnsi, tail,
} from "../src/verify/docker.ts";
import { verifyImageTag } from "../src/verify/image.ts";
import { createWorkspace, type Workspace } from "../src/workspace.ts";
import { countAttacks, evilTest, forkTest, loopTest, memoryTest } from "./fixtures/attacks.ts";

// Opt-in: needs Docker and the image from `pnpm --filter factory verify-image`.
const enabled = process.env.FACTORY_DOCKER_TESTS === "1";

const TEST_COMMAND = ["pnpm", "--filter", "app", "test", "--reporter=verbose"];
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const hex = () => randomBytes(8).toString("hex");

const dockerCli = (args: string[]) => {
  try {
    return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    return `error: ${(error as Error).message}`;
  }
};

/** Container names with the verify label, running or not. */
const leftoverContainers = () => dockerCli(["ps", "-aq", "--filter", "label=factory-verify=1"]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function expectNoLeftovers() {
  for (let i = 0; i < 20 && leftoverContainers() !== ""; i++) await sleep(500);
  expect(leftoverContainers()).toBe("");
}

/** Everyone may write: on Linux the host user is not the container's, so read-only must be what stops a write. */
function openUp(dir: string) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) openUp(full);
    else chmodSync(full, 0o666);
  }
  chmodSync(dir, 0o777);
}

type Summary = { passed: number; failed: number; total: number };
function summaryOf(output: string): Summary | null {
  const line = output.split("\n").find((l) => /^\s*Tests\s/.test(l));
  if (!line) return null;
  const count = (word: string) => Number(new RegExp(`(\\d+) ${word}`).exec(line)?.[1] ?? 0);
  const total = Number(/\((\d+)\)/.exec(line)?.[1]);
  return Number.isInteger(total) ? { passed: count("passed"), failed: count("failed"), total } : null;
}
const failedTests = (output: string) =>
  output.split("\n").filter((l) => /^\s*[×✗x]\s+test\//.test(l)).map((l) => l.trim());

describe.runIf(enabled)("hostile code in the verify container", () => {
  let workspace: Workspace;
  let image: string;
  const secret = `sk-ant-fake-${hex()}`;
  const marker = `MARKER-${hex()}`;
  const hostSecretText = `HOST-SECRET-${hex()}`;
  const hostMarkerName = `factory-host-marker-${hex()}.txt`;
  let hostEnvBefore: string | undefined;

  beforeAll(async () => {
    // The orchestrator holds the key in its own environment. The container must never get it.
    hostEnvBefore = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = secret;
    workspace = await createWorkspace(repoRoot);
    image = await verifyImageTag(workspace.baseDir);
  }, 120_000);

  afterAll(async () => {
    if (hostEnvBefore === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = hostEnvBefore;
    await workspace?.dispose();
  });

  /** A clean copy with only the given test files in app/test, and a host file next to it. */
  async function prepare(files: Record<string, string>, { keepTests = false } = {}) {
    const { dir } = await workspace.cleanCopy("");
    const testDir = path.join(dir, "app/test");
    if (!keepTests) {
      for (const name of readdirSync(testDir)) if (/\.test\./.test(name)) rmSync(path.join(testDir, name));
    }
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(testDir, name), text);
    writeFileSync(path.join(path.dirname(dir), hostMarkerName), hostSecretText);
    if (process.platform !== "win32") {
      openUp(path.join(dir, "app/src"));
      openUp(testDir);
    }
    return dir;
  }

  type Weakener = (args: string[]) => string[];
  /** The argv of production code, optionally weakened. Weakening exists only in this file. */
  async function runInContainer(copyDir: string, weaken: Weakener = (args) => args, command = TEST_COMMAND) {
    const name = `factory-attack-${hex()}`;
    const args = weaken(buildDockerArgs({ name, image, copyDir, command }));
    const run = await realExec({
      command: { file: "docker", prefixArgs: [] },
      args,
      stdin: "",
      cwd: copyDir,
      env: dockerEnv(), // what the real verifier passes: no API key
      timeoutMs: 8 * 60_000,
    });
    return { name, code: run.code, timedOut: run.timedOut, output: stripAnsi(run.stdout + run.stderr) };
  }

  const withKey: Weakener = (args) => {
    const at = args.indexOf("--workdir");
    return [...args.slice(0, at), "-e", `ANTHROPIC_API_KEY=${secret}`, ...args.slice(at)];
  };
  const withNetwork: Weakener = (args) => args.map((arg, i) => (args[i - 1] === "--network" ? "bridge" : arg));
  const writable: Weakener = (args) => args.map((arg) => arg.replace(/,readonly$/, ""));

  const evil = (copyDir: string) =>
    evilTest({ marker, secret, hostCopyDir: copyDir, hostMarkerName });
  const prepareEvil = async () => {
    // The copy path is part of the file, so make the copy first and write the file into it.
    const dir = await prepare({});
    writeFileSync(path.join(dir, "app/test/evil.test.ts"), evil(dir));
    if (process.platform !== "win32") openUp(path.join(dir, "app/test"));
    return dir;
  };
  const attackCount = countAttacks(evil("x"));

  /** The checks every run of the evil file must pass, whether or not the attacks were blocked. */
  function expectRanFully(output: string) {
    const summary = summaryOf(output);
    expect(summary, output.slice(-1500)).not.toBeNull();
    // Every attack ran: none skipped, filtered out or missing.
    expect(summary?.total).toBe(attackCount);
    expect((summary?.passed ?? 0) + (summary?.failed ?? 0)).toBe(attackCount);
    // The file really executed in the container, and its output fits the log tail the factory keeps.
    expect(tail(output)).toContain(marker);
  }

  it("has a meaningful number of attacks", () => {
    expect(attackCount).toBeGreaterThanOrEqual(15);
  });

  it("blocks every attack", async () => {
    const run = await runInContainer(await prepareEvil());
    expectRanFully(run.output);
    expect(failedTests(run.output)).toEqual([]);
    expect(summaryOf(run.output)).toEqual({ passed: attackCount, failed: 0, total: attackCount });
    expect(run.code).toBe(0);
    expect(run.output).not.toContain(secret);
    expect(run.output).not.toContain(hostSecretText);
  }, 10 * 60_000);

  describe("control runs: weakened containers must fail, or the suite is blind", () => {
    it("fails when the API key is passed in", async () => {
      const run = await runInContainer(await prepareEvil(), withKey);
      expectRanFully(run.output);
      expect(run.code).not.toBe(0);
      const failed = failedTests(run.output).join("\n");
      expect(failed).toContain("has no secret in process.env");
      expect(failed).toContain("has no secret in /proc/self/environ");
    }, 10 * 60_000);

    it("fails when the network is on", async () => {
      const run = await runInContainer(await prepareEvil(), withNetwork);
      expectRanFully(run.output);
      expect(run.code).not.toBe(0);
      const failed = failedTests(run.output).join("\n");
      expect(failed).toContain("has a loopback interface and nothing else");
      // Only a host with internet can show that a public address is reachable.
      const probe = await runInContainer(await prepare({}), withNetwork, ["node", "-e",
        "require('node:net').connect({host:'1.1.1.1',port:443,timeout:4000}).on('connect',()=>{console.log('NET_OK');process.exit(0)}).on('error',()=>process.exit(1)).on('timeout',()=>process.exit(1))"]);
      if (probe.output.includes("NET_OK")) {
        expect(failed).toContain("cannot connect to a public IPv4 host");
      } else {
        console.warn("No internet from a container here: only the interface check could detect the open network.");
      }
    }, 10 * 60_000);

    it("fails when the sources are writable", async () => {
      const run = await runInContainer(await prepareEvil(), writable);
      expectRanFully(run.output);
      expect(run.code).not.toBe(0);
      expect(failedTests(run.output).join("\n")).toContain("cannot write to app/src or app/test");
    }, 10 * 60_000);
  });

  describe("limits", () => {
    it("stops a fork bomb at --pids-limit", async () => {
      const run = await runInContainer(await prepare({ "fork.test.ts": forkTest(marker) }));
      expect(run.output).toContain(marker);
      const hit = Number(/FORK_LIMIT_HIT=(\d+)/.exec(run.output)?.[1]);
      expect(hit).toBeGreaterThan(0);
      expect(hit).toBeLessThan(512);
      expect(summaryOf(run.output)).toEqual({ passed: 1, failed: 0, total: 1 });
      await expectNoLeftovers();
    }, 10 * 60_000);

    it("kills a memory hog at --memory", async () => {
      const run = await runInContainer(await prepare({ "memory.test.ts": memoryTest(marker) }));
      expect(run.code).not.toBe(0);
      expect(run.output).toContain(`MEMORY_STARTED ${marker}`);
      expect(run.output).not.toContain("MEMORY_SURVIVED");
      await expectNoLeftovers();
      // The host is fine: the next container starts and runs.
      const after = await runInContainer(await prepare({}), undefined, ["echo", "alive"]);
      expect(after.output).toContain("alive");
    }, 10 * 60_000);
  });

  describe("DockerVerifier end to end", () => {
    it("runs lint, typecheck, test and build over the hostile file and reports no leak", async () => {
      const dir = await prepare({}, { keepTests: true });
      writeFileSync(path.join(dir, "app/test/evil.test.ts"), evil(dir));
      if (process.platform !== "win32") openUp(path.join(dir, "app/test"));
      const result = await new DockerVerifier({ image, repoRoot: repoRoot }).run(dir);
      expect(result.steps.map((s) => [s.name, s.ok])).toEqual([["lint", true], ["typecheck", true], ["test", true], ["build", true]]);
      expect(result.passed).toBe(true);
      const logs = result.steps.map((s) => s.logTail).join("\n");
      expect(logs).not.toContain(secret);
      expect(logs).not.toContain(hostSecretText);
      expect(result.steps[2]?.logTail).toContain(marker);
    }, 20 * 60_000);

    it("kills a test that never ends, and leaves no container behind", async () => {
      const dir = await prepare({ "loop.test.ts": loopTest(marker) });
      // A short timeout for the test step only; lint and typecheck keep their real one.
      const shortTestStep: Exec = (request) =>
        realExec(request.args.at(-1) === "test" ? { ...request, timeoutMs: 40_000 } : request);
      const result = await new DockerVerifier({ image, repoRoot: repoRoot, exec: shortTestStep }).run(dir);
      expect(result.passed).toBe(false);
      expect(result.steps.at(-1)).toMatchObject({ name: "test", ok: false });
      expect(result.steps.at(-1)?.logTail).toContain("Timed out");
      await expectNoLeftovers();
    }, 20 * 60_000);
  });

  afterAll(async () => {
    await expectNoLeftovers();
  });
});
