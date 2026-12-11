import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildEnv } from "../src/agent/args.ts";
import { exec, type ExecRequest } from "../src/agent/exec.ts";
import { resolveClaude, type Command } from "../src/agent/resolve.ts";

const fake = fileURLToPath(new URL("./fixtures/fake-claude.mjs", import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), "factory-exec-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (args: string[], overrides: Partial<ExecRequest> = {}) =>
  exec({
    command: { file: process.execPath, prefixArgs: [fake] },
    args,
    stdin: "",
    cwd: dir,
    env: buildEnv({ ...process.env, GITHUB_TOKEN: "nope" }),
    timeoutMs: 10_000,
    ...overrides,
  });

// Characters a shell would interpret. Without a shell they must arrive untouched.
const awkward = ['{"a":"b c"}', "Edit(app/src/**)", "%PATH%", "$HOME", "a & echo pwned", "`x`"];

describe("exec", () => {
  it("passes arguments and stdin through without a shell", async () => {
    const result = await run(["echo", ...awkward], { stdin: "the prompt ä €" });
    const seen = JSON.parse(result.stdout);

    expect(result).toMatchObject({ started: true, code: 0, timedOut: false });
    expect(seen.args).toEqual(awkward);
    expect(seen.stdin).toBe("the prompt ä €");
    expect(seen.env).not.toContain("GITHUB_TOKEN");
  });

  it("reports the exit code and stderr", async () => {
    expect(await run(["fail"])).toMatchObject({ code: 3, stderr: "boom", timedOut: false });
  });

  it("kills a process that runs too long", async () => {
    const result = await run(["hang"], { timeoutMs: 500 });
    expect(result).toMatchObject({ started: true, timedOut: true });
  });

  it("says when the process never started", async () => {
    const command: Command = { file: path.join(dir, "missing"), prefixArgs: [] };
    expect(await run([], { command })).toMatchObject({ started: false, code: null });
  });

  it.runIf(process.platform === "win32")("runs a real .cmd shim without a shell", async () => {
    const shim = path.join(dir, "claude.cmd");
    writeFileSync(path.join(dir, "cli.mjs"), `import ${JSON.stringify(new URL("./fixtures/fake-claude.mjs", import.meta.url).href)};`);
    writeFileSync(shim, '@ECHO off\r\nnode "%dp0%\\cli.mjs" %*\r\n');

    const command = resolveClaude({
      platform: "win32",
      env: { CLAUDE_BIN: shim },
      nodePath: process.execPath,
      exists: existsSync,
      readFile: (file) => readFileSync(file, "utf8"),
    });
    const result = await run(["echo", ...awkward], { command });
    expect(JSON.parse(result.stdout).args).toEqual(awkward);
  });
});
