import { describe, expect, it, vi } from "vitest";
import type { Exec, ExecResult } from "../src/agent/exec.ts";
import { runAgent } from "../src/agent/runAgent.ts";
import { IssueBudget } from "../src/budget.ts";
import { ROLES } from "../src/roles.ts";

const review = {
  verdict: "approve",
  criteriaMatchIssue: true,
  requirements: [{ requirement: "r", met: true }],
  findings: [],
};

const cliJson = (overrides: object = {}) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    total_cost_usd: 0.12,
    num_turns: 3,
    result: "done",
    structured_output: review,
    permission_denials: [],
    ...overrides,
  });

const reply = (overrides: Partial<ExecResult> = {}): ExecResult => ({
  started: true,
  code: 0,
  stdout: cliJson(),
  stderr: "",
  timedOut: false,
  ...overrides,
});

function setup(result: ExecResult = reply(), budget = new IssueBudget()) {
  const exec = vi.fn<Exec>().mockResolvedValue(result);
  const deps = {
    budget,
    exec,
    command: { file: "claude", prefixArgs: [] },
    env: { ANTHROPIC_API_KEY: "test-key", GITHUB_TOKEN: "nope" },
  };
  return { exec, deps, budget };
}

const request = { prompt: "--dangerously-skip-permissions", cwd: "/repo" };

describe("runAgent", () => {
  it("returns validated output and records the cost", async () => {
    const { deps, budget, exec } = setup();
    const result = await runAgent(ROLES.reviewer, request, deps);

    expect(result).toEqual({ ok: true, output: review, costUsd: 0.12, turns: 3, denials: [] });
    expect(budget.spentUsd).toBe(0.12);
    expect(exec).toHaveBeenCalledOnce();
  });

  it("sends the prompt over stdin with a filtered environment", async () => {
    const { deps, exec } = setup();
    await runAgent(ROLES.reviewer, request, deps);

    const call = exec.mock.calls[0]![0];
    expect(call.stdin).toBe(request.prompt);
    expect(call.args).not.toContain(request.prompt);
    expect(call.env).not.toHaveProperty("GITHUB_TOKEN");
    expect(call.cwd).toBe("/repo");
    expect(call.timeoutMs).toBe(ROLES.reviewer.timeoutMs);
  });

  it("returns the final text for a role without a schema", async () => {
    const { deps } = setup();
    const result = await runAgent(ROLES.implementer, request, deps);
    expect(result).toMatchObject({ ok: true, output: "done" });
  });

  it("passes the clamped cap to the CLI", async () => {
    const budget = new IssueBudget();
    budget.charge(1);
    const { deps, exec } = setup(reply(), budget);
    await runAgent(ROLES.implementer, request, deps);

    const { args } = exec.mock.calls[0]![0];
    expect(args[args.indexOf("--max-budget-usd") + 1]).toBe("0.6");
  });

  it("does not spawn without budget", async () => {
    const budget = new IssueBudget();
    budget.charge(2);
    const { deps, exec } = setup(reply(), budget);
    const result = await runAgent(ROLES.reviewer, request, deps);

    expect(result).toMatchObject({ ok: false, reason: "budget", costUsd: 0 });
    expect(exec).not.toHaveBeenCalled();
  });

  it("does not spawn without an API key", async () => {
    const { deps, exec } = setup();
    const result = await runAgent(ROLES.reviewer, request, { ...deps, env: {} });

    expect(result).toMatchObject({ ok: false, reason: "cli_error", costUsd: 0 });
    expect(exec).not.toHaveBeenCalled();
  });

  it.each([
    ["max_turns", { subtype: "error_max_turns", is_error: true }],
    ["budget", { subtype: "error_max_budget_usd", is_error: true }],
    ["invalid_output", { subtype: "error_max_structured_output_retries", is_error: true }],
    ["cli_error", { subtype: "error_during_execution", is_error: true }],
    ["cli_error", { subtype: "success", is_error: true }],
    ["invalid_output", { structured_output: undefined }],
    ["invalid_output", { structured_output: { verdict: "ship it", findings: [] } }],
    ["invalid_output", { structured_output: { ...review, extra: true } }],
  ])("reports %s for %j", async (reason, overrides) => {
    const { deps } = setup(reply({ stdout: cliJson(overrides) }));
    const result = await runAgent(ROLES.reviewer, request, deps);
    expect(result).toMatchObject({ ok: false, reason, costUsd: 0.12 });
  });

  it("does not trust a success report from a failed process", async () => {
    const { deps } = setup(reply({ code: 1 }));
    const result = await runAgent(ROLES.reviewer, request, deps);
    expect(result).toMatchObject({ ok: false, reason: "cli_error" });
  });

  it.each([
    ["timeout", { timedOut: true, code: null }],
    ["invalid_output", { stdout: "not json" }],
    ["invalid_output", { stdout: cliJson({ total_cost_usd: -1 }) }],
    ["cli_error", { stdout: "", stderr: "crashed", code: 1 }],
  ])("charges the whole cap on %s with no usable cost (%j)", async (reason, overrides) => {
    const { deps, budget } = setup(reply(overrides));
    const result = await runAgent(ROLES.reviewer, request, deps);

    expect(result).toMatchObject({ ok: false, reason, costUsd: ROLES.reviewer.capUsd });
    expect(budget.spentUsd).toBe(ROLES.reviewer.capUsd);
  });

  it("charges nothing when the process never started", async () => {
    const { deps, budget } = setup(reply({ started: false, code: null, stdout: "" }));
    const result = await runAgent(ROLES.reviewer, request, deps);

    expect(result).toMatchObject({ ok: false, reason: "cli_error", costUsd: 0 });
    expect(budget.spentUsd).toBe(0);
  });

  it("lists denied tool calls", async () => {
    const denials = [{ tool_name: "Edit", tool_input: { file_path: "/repo/package.json" } }];
    const { deps } = setup(reply({ stdout: cliJson({ permission_denials: denials }) }));
    const result = await runAgent(ROLES.reviewer, request, deps);
    expect(result.denials).toEqual([{ tool: "Edit", target: "/repo/package.json" }]);
  });

  it("never puts the API key in an error message", async () => {
    const { deps } = setup(reply({ stdout: "", stderr: "bad key test-key", code: 1 }));
    const result = await runAgent(ROLES.reviewer, request, deps);
    expect(JSON.stringify(result)).not.toContain("test-key");
  });
});
