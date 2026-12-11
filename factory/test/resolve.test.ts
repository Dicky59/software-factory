import { describe, expect, it } from "vitest";
import { resolveClaude, type ResolveHost } from "../src/agent/resolve.ts";

const host = (
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  files: Record<string, string>,
): ResolveHost => ({
  platform,
  env,
  nodePath: "NODE",
  exists: (file) => file in files,
  readFile: (file) => files[file]!,
});

describe("resolveClaude on Linux", () => {
  it("takes the first claude on PATH", () => {
    const command = resolveClaude(
      host("linux", { PATH: "/a:/b:/c" }, { "/b/claude": "", "/c/claude": "" }),
    );
    expect(command).toEqual({ file: "/b/claude", prefixArgs: [] });
  });

  it("skips relative PATH entries", () => {
    const files = { "node_modules/.bin/claude": "", "/usr/bin/claude": "" };
    const command = resolveClaude(
      host("linux", { PATH: "node_modules/.bin:/usr/bin" }, files),
    );
    expect(command.file).toBe("/usr/bin/claude");
  });

  it("fails clearly when there is no CLI", () => {
    expect(() => resolveClaude(host("linux", { PATH: "/a" }, {}))).toThrow(/not found/);
  });
});

describe("resolveClaude on Windows", () => {
  const dir = "C:\\npm";
  const shim = `${dir}\\claude.cmd`;

  it("takes claude.exe from Path", () => {
    const command = resolveClaude(
      host("win32", { Path: "C:\\bin" }, { "C:\\bin\\claude.exe": "" }),
    );
    expect(command).toEqual({ file: "C:\\bin\\claude.exe", prefixArgs: [] });
  });

  it("ignores the extensionless shell script npm also installs", () => {
    expect(() =>
      resolveClaude(host("win32", { Path: dir }, { [`${dir}\\claude`]: "" })),
    ).toThrow(/not found/);
  });

  it("follows an npm shim to the native binary", () => {
    const binary = `${dir}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
    const files = {
      [shim]: '@ECHO off\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n',
      [binary]: "",
    };
    const command = resolveClaude(host("win32", { Path: dir }, files));
    expect(command).toEqual({ file: binary, prefixArgs: [] });
  });

  it("follows a script shim and runs it with Node, not with node.exe from the shim", () => {
    const script = `${dir}\\node_modules\\cc\\cli.js`;
    const files = {
      [shim]: 'IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\cc\\cli.js" %*\r\n',
      [`${dir}\\node.exe`]: "",
      [script]: "",
    };
    const command = resolveClaude(host("win32", { Path: dir }, files));
    expect(command).toEqual({ file: "NODE", prefixArgs: [script] });
  });

  it("follows a pnpm shim", () => {
    const script = "C:\\pnpm\\global\\cli.js";
    const files = {
      "C:\\pnpm\\claude.cmd": '@SETLOCAL\r\nnode  "%~dp0\\global\\cli.js" %*\r\n',
      [script]: "",
    };
    const command = resolveClaude(host("win32", { Path: "C:\\pnpm" }, files));
    expect(command).toEqual({ file: "NODE", prefixArgs: [script] });
  });

  it("fails clearly on a shim that leads nowhere", () => {
    expect(() =>
      resolveClaude(host("win32", { Path: dir }, { [shim]: "@ECHO off" })),
    ).toThrow(/shim/);
  });
});

describe("CLAUDE_BIN", () => {
  it("overrides PATH", () => {
    const command = resolveClaude(
      host("linux", { CLAUDE_BIN: "/opt/cli.mjs", PATH: "/a" }, { "/a/claude": "" }),
    );
    expect(command).toEqual({ file: "NODE", prefixArgs: ["/opt/cli.mjs"] });
  });
});
