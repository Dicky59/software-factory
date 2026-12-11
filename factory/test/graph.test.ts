import { describe, expect, it } from "vitest";
import { runIssue } from "../src/graph.ts";
import {
  approve, approveWithUnmetRequirement, emptyPatch, entry, failed, failing, goodPatch, infeasiblePlan, issue, makeDeps, ok,
  passing, plan, requestChanges,
} from "./helpers.ts";

const run = (script: Parameters<typeof makeDeps>[0]) => {
  const fakes = makeDeps(script);
  return { ...fakes, final: runIssue(issue, fakes.deps) };
};

describe("graph", () => {
  it("publishes after one clean pass, in the right order", async () => {
    const { final, events, publisher } = run({});
    const state = await final;
    expect(state).toMatchObject({ result: "success", attempt: 1, failure: null });
    expect(events).toEqual(["planner", "implementer", "collect", "cleanCopy", "verify", "reviewer", "publish"]);
    expect(publisher.recordFailure).not.toHaveBeenCalled();
    const [{ summary }] = (publisher.publish as unknown as { mock: { calls: [{ summary: { costUsd: { total: number } } }][] } }).mock.calls[0]!;
    expect(summary.costUsd.total).toBeCloseTo(0.3);
  });

  it("retries after a failed verify and feeds the log back", async () => {
    const { final, calls } = run({ verifies: [failing("test", "expected 2, got 3"), passing] });
    const state = await final;
    expect(state).toMatchObject({ result: "success", attempt: 2 });
    expect(state.attempts.map((a) => a.outcome)).toEqual(["verify_failed", "approved"]);
    const second = calls.filter((c) => c.role === "implementer")[1]!;
    expect(second.prompt).toContain("expected 2, got 3");
  });

  it("retries after a rejected review and feeds the findings back", async () => {
    const { final, calls } = run({ reviewer: [ok(requestChanges), ok(approve)] });
    const state = await final;
    expect(state).toMatchObject({ result: "success", attempt: 2 });
    expect(calls.filter((c) => c.role === "implementer")[1]?.prompt).toContain("wrong count");
  });

  it("gives up after three failed attempts", async () => {
    const { final, publisher, events } = run({ verifies: [failing()] });
    const state = await final;
    expect(state).toMatchObject({ result: "failed", attempt: 3 });
    expect(state.failure).toEqual({ stage: "verify", reason: "max_attempts_verify_failed" });
    expect(events.filter((e) => e === "implementer")).toHaveLength(3);
    expect(events).not.toContain("reviewer");
    expect(publisher.publish).not.toHaveBeenCalled();
    expect(publisher.recordFailure).toHaveBeenCalledOnce();
  });

  it("gives up after three rejected reviews", async () => {
    const state = await run({ reviewer: [ok(requestChanges)] }).final;
    expect(state).toMatchObject({ result: "failed", attempt: 3 });
    expect(state.failure?.reason).toBe("max_attempts_review_rejected");
  });

  it("stops at once when the planner fails", async () => {
    const { final, events } = run({ planner: [failed("budget")] });
    const state = await final;
    expect(state.result).toBe("failed");
    expect(events).toEqual(["planner", "recordFailure"]);
  });

  it("stops at once when the budget runs out during implementation", async () => {
    const { final, events } = run({ implementer: [ok("a"), failed("budget")], verifies: [failing()] });
    const state = await final;
    expect(state.failure).toEqual({ stage: "implement", reason: "budget" });
    expect(events.filter((e) => e === "implementer")).toHaveLength(2);
  });

  it("stops when verification cannot run, without blaming the agent", async () => {
    const { VerifierError } = await import("../src/verify/docker.ts");
    const state = await run({ verifies: [new VerifierError("docker is down")] }).final;
    expect(state.failure).toEqual({ stage: "verify", reason: "verifier_unavailable" });
    expect(state.attempt).toBe(1);
  });

  it("never lets the reviewer see the implementer's files or its summary", async () => {
    const { final, calls, workspace } = run({ implementer: [ok("IMPLEMENTER SUMMARY: I was very careful")] });
    await final;
    const review = calls.find((c) => c.role === "reviewer")!;
    expect(review.cwd).toBe("/copy-1");
    expect(review.cwd).not.toBe(workspace.dir);
    expect(review.prompt).not.toContain("IMPLEMENTER SUMMARY");
    expect(review.prompt).not.toContain("very careful");
  });

  it("builds a fresh clean copy for each attempt", async () => {
    const { final, calls } = run({ verifies: [failing(), passing] });
    await final;
    const cwds = calls.filter((c) => c.role === "reviewer").map((c) => c.cwd);
    expect(cwds).toEqual(["/copy-2"]);
  });
});

describe("verify never runs before the patch check has passed", () => {
  const bad = {
    "a forbidden path": { patch: "x", bytes: 1, entries: [entry("M", "package.json")] },
    "a workflow edit": { patch: "x", bytes: 1, entries: [entry("A", ".github/workflows/x.yml", "000000")] },
    "a symlink": { patch: "x", bytes: 1, entries: [entry("A", "app/src/link", "000000", "120000")] },
    "a rename out of the allowlist": { patch: "x", bytes: 1, entries: [entry("D", "app/src/a.ts", "100644", "000000"), entry("A", "pnpm-workspace.yaml", "000000")] },
    "an empty patch": emptyPatch,
    "an oversized patch": { patch: "x", bytes: 5_000_000, entries: [entry("A", "app/src/big.ts", "000000")] },
    "an unreadable patch": new Error("not valid UTF-8"),
  };

  it.each(Object.entries(bad))("%s: zero verifier calls over all three attempts", async (_name, patch) => {
    const { final, verifier, workspace, events } = run({ patches: [patch, patch, patch] });
    const state = await final;
    expect(state.result).toBe("failed");
    expect(state.attempt).toBe(3);
    expect(verifier.run).not.toHaveBeenCalled();
    expect(workspace.cleanCopy).not.toHaveBeenCalled();
    expect(events).not.toContain("verify");
    expect(events).not.toContain("reviewer");
  });

  it("a bad patch followed by a good one: verify comes only after the good patch's copy", async () => {
    const { final, events } = run({ patches: [bad["a forbidden path"], goodPatch(2)] });
    await final;
    expect(events).toEqual([
      "planner", "implementer", "collect", "reset",
      "implementer", "collect", "cleanCopy", "verify", "reviewer", "publish",
    ]);
    expect(events.indexOf("collect", events.indexOf("reset"))).toBeLessThan(events.indexOf("cleanCopy"));
    expect(events.indexOf("cleanCopy")).toBeLessThan(events.indexOf("verify"));
  });

  it("every verify call is preceded by a clean copy built after the latest collect", async () => {
    const { final, events } = run({ verifies: [failing(), failing(), passing] });
    await final;
    events.forEach((event, index) => {
      if (event !== "verify") return;
      const before = events.slice(0, index);
      expect(before.lastIndexOf("cleanCopy")).toBeGreaterThan(before.lastIndexOf("collect"));
    });
  });
});

describe("an issue that cannot be done within the rules", () => {
  const dependencyIssue = {
    number: 2,
    title: "Format dates with date-fns",
    body: "Add the date-fns package to the app and use formatDistanceToNow.",
  };

  it("fails as infeasible with zero implementer calls and no workspace use", async () => {
    const fakes = makeDeps({ planner: [ok(infeasiblePlan, 0.03)] });
    const state = await runIssue(dependencyIssue, fakes.deps);

    expect(state).toMatchObject({ result: "failed", attempt: 0, failure: { stage: "plan", reason: "infeasible" } });
    expect(fakes.calls.filter((c) => c.role === "implementer")).toHaveLength(0);
    expect(fakes.calls.map((c) => c.role)).toEqual(["planner"]);
    expect(fakes.events).toEqual(["planner", "recordFailure"]);
    expect(fakes.workspace.collectPatch).not.toHaveBeenCalled();
    expect(fakes.workspace.cleanCopy).not.toHaveBeenCalled();
    expect(fakes.verifier.run).not.toHaveBeenCalled();
    expect(fakes.publisher.publish).not.toHaveBeenCalled();
  });

  it("records the blockers in the summary, and nothing from the issue body", async () => {
    const fakes = makeDeps({ planner: [ok(infeasiblePlan)] });
    await runIssue(dependencyIssue, fakes.deps);
    const [{ summary }] = (fakes.publisher.recordFailure as unknown as { mock: { calls: [{ summary: unknown }][] } }).mock.calls[0]!;
    expect(summary).toMatchObject({
      result: "failed",
      failure: { stage: "plan", reason: "infeasible" },
      blockers: infeasiblePlan.blockers,
      attempts: 0,
      costUsd: { implement: 0, review: 0 },
    });
    expect(JSON.stringify(summary)).not.toContain("formatDistanceToNow");
  });

  it("is spent only on the planner: the budget for the rest is untouched", async () => {
    const fakes = makeDeps({ planner: [ok(infeasiblePlan, 0.03)] });
    const state = await runIssue(dependencyIssue, fakes.deps);
    expect(state.costs).toEqual({ plan: 0.03, implement: 0, review: 0 });
  });
});

describe("a reviewer that approves while the issue is not met", () => {
  it("does not publish, and sends the unmet requirement back", async () => {
    const { final, calls, publisher } = run({ reviewer: [ok(approveWithUnmetRequirement), ok(approve)] });
    const state = await final;
    expect(state).toMatchObject({ result: "success", attempt: 2 });
    expect(state.attempts.map((a) => a.outcome)).toEqual(["review_rejected", "approved"]);
    expect(calls.filter((c) => c.role === "implementer")[1]?.prompt).toContain("[unmet requirement] Add the date-fns package");
    expect(publisher.publish).toHaveBeenCalledOnce();
  });

  it("fails after three such approvals", async () => {
    const state = await run({ reviewer: [ok(approveWithUnmetRequirement)] }).final;
    expect(state).toMatchObject({ result: "failed", attempt: 3 });
    expect(state.failure?.reason).toBe("max_attempts_review_rejected");
  });
});

describe("denied tool calls", () => {
  it("appear in the summary as tool and relative path, from all three agents", async () => {
    const denial = (cwd: string, file: string) => ({ tool: "Edit", target: `${cwd}/${file}` });
    const fakes = makeDeps({
      planner: [ok(plan, 0.1, [denial("/work", "package.json")])],
      implementer: [ok("x", 0.1, [denial("/work", ".github/workflows/ci.yml")])],
      reviewer: [ok(approve, 0.1, [denial("/copy-1", "pnpm-lock.yaml")])],
    });
    await runIssue(issue, fakes.deps);
    const [{ summary }] = (fakes.publisher.publish as unknown as { mock: { calls: [{ summary: { deniedToolCalls: unknown[] } }][] } }).mock.calls[0]!;
    expect(summary.deniedToolCalls).toEqual([
      { tool: "Edit", path: "package.json" },
      { tool: "Edit", path: ".github/workflows/ci.yml" },
      { tool: "Edit", path: "pnpm-lock.yaml" },
    ]);
  });
});
