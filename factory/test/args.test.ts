import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildArgs, buildEnv, redact } from "../src/agent/args.ts";
import { ROLES } from "../src/roles.ts";

const valuesAfter = (args: string[], flag: string) => {
  const rest = args.slice(args.indexOf(flag) + 1);
  const end = rest.findIndex((arg) => arg.startsWith("--"));
  return end === -1 ? rest : rest.slice(0, end);
};

describe("buildArgs", () => {
  it("passes exactly these flags for the planner", () => {
    const args = buildArgs(ROLES.planner, 0.4);
    expect(args.slice(0, -1)).toEqual([
      "--bare",
      "--restricted",
      "-p",
      "--output-format", "json",
      "--permission-mode", "dontAsk",
      "--tools", "Read,Glob,Grep",
      "--disallowedTools", "Read(**/.env*)",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--max-turns", "20",
      "--max-budget-usd", "0.4",
      "--model", "claude-sonnet-5-5",
      "--append-system-prompt-file", ROLES.planner.promptFile,
      "--json-schema",
    ]);
    expect(JSON.parse(args.at(-1)!)).toMatchObject({
      type: "object",
      required: ["feasible", "blockers", "summary", "steps", "acceptanceCriteria"],
      additionalProperties: false,
    });
  });

  it("lets only the implementer edit, and only app/src and app/test", () => {
    const implementer = buildArgs(ROLES.implementer, 1);
    expect(valuesAfter(implementer, "--tools")).toEqual(["Read,Glob,Grep,Edit,Write"]);
    expect(valuesAfter(implementer, "--allowedTools")).toEqual([
      "Edit(app/src/**)",
      "Edit(app/test/**)",
    ]);
    expect(implementer).not.toContain("--json-schema");

    for (const role of [ROLES.planner, ROLES.reviewer]) {
      const args = buildArgs(role, 0.4);
      expect(valuesAfter(args, "--tools")).toEqual(["Read,Glob,Grep"]);
      expect(args).not.toContain("--allowedTools");
    }
  });

  it("gives no role a shell or a permission bypass", () => {
    for (const role of Object.values(ROLES)) {
      const joined = buildArgs(role, 0.4).join(" ");
      expect(joined).not.toMatch(/Bash|PowerShell|WebFetch|dangerously|bypassPermissions/);
    }
  });

  it("points every role at a prompt file that exists", () => {
    for (const role of Object.values(ROLES)) expect(existsSync(role.promptFile)).toBe(true);
  });
});

describe("buildEnv", () => {
  it("keeps only allowlisted variables", () => {
    const env = buildEnv({
      Path: "C:\\bin",
      HOME: "/home/runner",
      ANTHROPIC_API_KEY: "test-key",
      GITHUB_TOKEN: "nope",
      ACTIONS_RUNTIME_TOKEN: "nope",
      NODE_OPTIONS: "--require evil",
      ANTHROPIC_BASE_URL: "https://example.test",
    });
    expect(env).toEqual({
      Path: "C:\\bin",
      HOME: "/home/runner",
      ANTHROPIC_API_KEY: "test-key",
      DISABLE_AUTOUPDATER: "1",
    });
  });
});

describe("redact", () => {
  it("removes every occurrence of the key", () => {
    expect(redact("a test-key b test-key", "test-key")).toBe("a [redacted] b [redacted]");
    expect(redact("unchanged", undefined)).toBe("unchanged");
  });
});
