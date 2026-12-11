import { describe, expect, it } from "vitest";
import { makeFailNode } from "../src/nodes/fail.ts";
import { makeImplementNode } from "../src/nodes/implement.ts";
import { makePlanNode } from "../src/nodes/plan.ts";
import { makePublishNode } from "../src/nodes/publish.ts";
import { makeReviewNode } from "../src/nodes/review.ts";
import { makeVerifyNode } from "../src/nodes/verify.ts";
import { initialState, type FactoryState } from "../src/state.ts";
import { VerifierError } from "../src/verify/docker.ts";
import {
  approve, approveWithUnmetRequirement, emptyPatch, entry, failed, failing, goodPatch, infeasiblePlan, issue, makeDeps, ok,
  passing, plan, requestChanges,
} from "./helpers.ts";

const state = (change: Partial<FactoryState> = {}): FactoryState => ({ ...initialState(issue), ...change });
const checked = (change: Partial<FactoryState> = {}) =>
  state({
    plan, attempt: 1, patch: "diff", patchChecked: true, copyDir: "/copy-1",
    attempts: [{ attempt: 1, outcome: "implemented" }], ...change,
  });

describe("plan node", () => {
  it("stores the plan and its cost", async () => {
    const { deps, calls } = makeDeps({ planner: [ok(plan, 0.2)] });
    const update = await makePlanNode(deps)(state());
    expect(update).toEqual({ plan, costs: { plan: 0.2, implement: 0, review: 0 }, denials: [] });
    expect(calls[0]).toMatchObject({ role: "planner", cwd: "/work" });
    expect(calls[0]?.prompt).toContain("Count open tasks");
  });

  it.each(["budget", "invalid_output", "timeout"] as const)("fails the run when the planner fails with %s", async (reason) => {
    const { deps } = makeDeps({ planner: [failed(reason, 0.3)] });
    const update = await makePlanNode(deps)(state());
    expect(update.failure).toEqual({ stage: "plan", reason: `planner_${reason}` });
    expect(update.costs?.plan).toBe(0.3);
    expect(JSON.stringify(update)).not.toContain("private");
  });
});

describe("implement node", () => {
  it("accepts a good patch: checked, with a clean copy", async () => {
    const { deps, events, calls } = makeDeps({ patches: [goodPatch()] });
    const update = await makeImplementNode(deps)(state({ plan }));
    expect(update).toMatchObject({
      attempt: 1, patchChecked: true, copyDir: "/copy-1", feedback: null,
      attempts: [{ attempt: 1, outcome: "implemented" }], verify: null, review: null,
      costs: { implement: 0.1 },
    });
    expect(update.patch).toBe(goodPatch().patch);
    expect(events).toEqual(["implementer", "collect", "cleanCopy"]);
    expect(calls[0]?.cwd).toBe("/work");
  });

  it("passes earlier feedback to the agent", async () => {
    const { deps, calls } = makeDeps();
    await makeImplementNode(deps)(state({ plan, feedback: "Step test failed", attempt: 1 }));
    expect(calls[0]?.prompt).toContain("Step test failed");
  });

  it("rejects a patch outside the allowlist, resets, and never builds a copy", async () => {
    const bad = { patch: "x", bytes: 1, entries: [entry("M", "package.json")] };
    const { deps, events, workspace } = makeDeps({ patches: [bad] });
    const update = await makeImplementNode(deps)(state({ plan }));
    expect(update).toMatchObject({ patchChecked: false, copyDir: null, patch: "" });
    expect(update.attempts?.[0]?.outcome).toBe("patch_rejected");
    expect(update.feedback).toContain('"package.json"');
    expect(workspace.reset).toHaveBeenCalledOnce();
    expect(workspace.cleanCopy).not.toHaveBeenCalled();
    expect(events).not.toContain("cleanCopy");
  });

  it("rejects an empty patch without resetting", async () => {
    const { deps, workspace } = makeDeps({ patches: [emptyPatch] });
    const update = await makeImplementNode(deps)(state({ plan }));
    expect(update.attempts?.[0]?.outcome).toBe("empty_patch");
    expect(update.patchChecked).toBe(false);
    expect(workspace.cleanCopy).not.toHaveBeenCalled();
  });

  it("treats an unreadable patch and an unapplicable one as rejected", async () => {
    const unreadable = makeDeps({ patches: [new Error("not valid UTF-8")] });
    expect((await makeImplementNode(unreadable.deps)(state({ plan }))).attempts?.[0]?.outcome).toBe("patch_rejected");

    const unapplicable = makeDeps({ patches: [goodPatch()] });
    unapplicable.workspace.cleanCopy = async () => {
      throw new Error("does not apply");
    };
    const update = await makeImplementNode(unapplicable.deps)(state({ plan }));
    expect(update).toMatchObject({ patchChecked: false, copyDir: null });
    expect(update.attempts?.[0]?.outcome).toBe("patch_rejected");
  });

  it("fails the run on budget, and retries on other agent failures", async () => {
    const budget = makeDeps({ implementer: [failed("budget", 0.5)] });
    const stopped = await makeImplementNode(budget.deps)(state({ plan }));
    expect(stopped.failure).toEqual({ stage: "implement", reason: "budget" });
    expect(stopped.costs?.implement).toBe(0.5);

    const turns = makeDeps({ implementer: [failed("max_turns")] });
    const retry = await makeImplementNode(turns.deps)(state({ plan }));
    expect(retry.failure).toBeUndefined();
    expect(retry.attempts?.[0]?.outcome).toBe("agent_failed");
    expect(retry.patchChecked).toBe(false);
    expect(turns.workspace.collectPatch).not.toHaveBeenCalled();
  });

  it("clears everything from the previous attempt", async () => {
    const { deps } = makeDeps({ patches: [emptyPatch] });
    const update = await makeImplementNode(deps)(
      checked({ verify: passing, review: approve, attempts: [{ attempt: 1, outcome: "approved" }] }),
    );
    expect(update).toMatchObject({ attempt: 2, patchChecked: false, copyDir: null, verify: null, review: null });
    expect(update.attempts).toHaveLength(2);
  });

  it("refuses to run without a plan, or with an infeasible one, and calls nothing", async () => {
    for (const bad of [null, infeasiblePlan]) {
      const { deps, workspace } = makeDeps();
      await expect(makeImplementNode(deps)(state({ plan: bad }))).rejects.toThrow(/without a feasible plan/);
      expect(deps.run).not.toHaveBeenCalled();
      expect(workspace.collectPatch).not.toHaveBeenCalled();
    }
  });
});

describe("verify node", () => {
  it("records a pass", async () => {
    const { deps, verifier } = makeDeps({ verifies: [passing] });
    const update = await makeVerifyNode(deps)(checked());
    expect(verifier.run).toHaveBeenCalledWith("/copy-1");
    expect(update.verify).toBe(passing);
    expect(update.attempts?.[0]?.outcome).toBe("verified");
  });

  it("records the failed step and feeds its log back", async () => {
    const { deps } = makeDeps({ verifies: [failing("typecheck", "TS2322 at tasks.ts")] });
    const update = await makeVerifyNode(deps)(checked());
    expect(update.attempts?.[0]).toMatchObject({ outcome: "verify_failed", failedStep: "typecheck" });
    expect(update.feedback).toContain("typecheck");
    expect(update.feedback).toContain("TS2322");
  });

  it("fails the run, not the attempt, when verification could not happen", async () => {
    const { deps } = makeDeps({ verifies: [new VerifierError("docker is down")] });
    const update = await makeVerifyNode(deps)(checked());
    expect(update.failure).toEqual({ stage: "verify", reason: "verifier_unavailable" });
  });

  it("does not hide unexpected errors", async () => {
    const { deps } = makeDeps({ verifies: [new Error("bug")] });
    await expect(makeVerifyNode(deps)(checked())).rejects.toThrow("bug");
  });

  it.each([
    ["no patch check", { patchChecked: false }],
    ["no clean copy", { copyDir: null }],
  ])("refuses to run with %s, without touching the verifier", async (_name, change) => {
    const { deps, verifier } = makeDeps();
    await expect(makeVerifyNode(deps)(checked(change))).rejects.toThrow(/before the patch check/);
    expect(verifier.run).not.toHaveBeenCalled();
  });
});

describe("review node", () => {
  it("reviews in the clean copy and records an approval", async () => {
    const { deps, calls } = makeDeps({ reviewer: [ok(approve, 0.05)] });
    const update = await makeReviewNode(deps)(checked({ verify: passing, attempts: [{ attempt: 1, outcome: "verified" }] }));
    expect(calls[0]).toMatchObject({ role: "reviewer", cwd: "/copy-1" });
    expect(calls[0]?.prompt).toContain("shows the count");
    expect(update.attempts?.[0]).toMatchObject({ outcome: "approved", verdict: "approve" });
    expect(update.costs?.review).toBe(0.05);
    expect(update.feedback).toBeNull();
  });

  it("turns findings into feedback when it asks for changes", async () => {
    const { deps } = makeDeps({ reviewer: [ok(requestChanges)] });
    const update = await makeReviewNode(deps)(checked());
    expect(update.attempts?.[0]?.outcome).toBe("review_rejected");
    expect(update.feedback).toContain("[major] app/src/x.ts: wrong count");
  });

  it("rejects an approval that carries a blocker", async () => {
    const { deps } = makeDeps({ reviewer: [ok({ ...approve, findings: [{ severity: "blocker", message: "leaks" }] })] });
    const update = await makeReviewNode(deps)(checked());
    expect(update.attempts?.[0]?.outcome).toBe("review_rejected");
  });

  it("fails the run when the reviewer fails", async () => {
    const { deps } = makeDeps({ reviewer: [failed("invalid_output", 0.2)] });
    const update = await makeReviewNode(deps)(checked());
    expect(update.failure).toEqual({ stage: "review", reason: "reviewer_invalid_output" });
    expect(update.costs?.review).toBe(0.2);
  });

  it("refuses to run before the patch check", async () => {
    const { deps } = makeDeps();
    await expect(makeReviewNode(deps)(checked({ patchChecked: false }))).rejects.toThrow(/before the patch check/);
    expect(deps.run).not.toHaveBeenCalled();
  });
});

describe("publish node", () => {
  it("hands over the patch and a summary", async () => {
    const { deps, publisher } = makeDeps();
    const done = checked({
      review: approve, attempts: [{ attempt: 1, outcome: "approved" }],
      costs: { plan: 0.1, implement: 0.2, review: 0.05 },
    });
    expect(await makePublishNode(deps)(done)).toEqual({ result: "success" });
    expect(publisher.publish).toHaveBeenCalledWith({
      issue, patch: "diff",
      summary: expect.objectContaining({ result: "success", durationMs: 3000, attempts: 1, failure: null }),
    });
  });

  it("refuses to publish an unreviewed change", async () => {
    await expect(makePublishNode(makeDeps().deps)(checked({ review: null }))).rejects.toThrow();
  });
});

describe("fail node", () => {
  it("keeps a hard failure", async () => {
    const { deps, publisher } = makeDeps();
    const failure = { stage: "plan" as const, reason: "planner_budget" };
    expect(await makeFailNode(deps)(state({ failure }))).toEqual({ failure, result: "failed" });
    expect(publisher.recordFailure).toHaveBeenCalledOnce();
  });

  it("explains running out of attempts from the last outcome", async () => {
    const { deps } = makeDeps();
    const update = await makeFailNode(deps)(
      state({ attempt: 3, attempts: [{ attempt: 3, outcome: "verify_failed", failedStep: "test" }] }),
    );
    expect(update.failure).toEqual({ stage: "verify", reason: "max_attempts_verify_failed" });
  });
});

describe("infeasible plans", () => {
  it("end the run at the planner, keeping the plan for the summary", async () => {
    const { deps } = makeDeps({ planner: [ok(infeasiblePlan, 0.07)] });
    const update = await makePlanNode(deps)(state());
    expect(update.failure).toEqual({ stage: "plan", reason: "infeasible" });
    expect(update.plan).toEqual(infeasiblePlan);
    expect(update.costs?.plan).toBe(0.07);
  });
});

describe("review against the issue", () => {
  it("rejects an approval with an unmet requirement and feeds the requirement back", async () => {
    const { deps } = makeDeps({ reviewer: [ok(approveWithUnmetRequirement)] });
    const update = await makeReviewNode(deps)(checked());
    expect(update.attempts?.[0]).toMatchObject({ outcome: "review_rejected", verdict: "approve" });
    expect(update.feedback).toContain("[unmet requirement] Add the date-fns package");
  });

  it("rejects an approval whose criteria differ from the issue", async () => {
    const { deps } = makeDeps({ reviewer: [ok({ ...approve, criteriaMatchIssue: false })] });
    const update = await makeReviewNode(deps)(checked());
    expect(update.attempts?.[0]?.outcome).toBe("review_rejected");
    expect(update.feedback).toContain("do not match the issue");
  });

  it("shows the reviewer the issue as the authority", async () => {
    const { deps, calls } = makeDeps();
    await makeReviewNode(deps)(checked());
    expect(calls[0]?.prompt).toContain("The issue is authoritative");
    expect(calls[0]?.prompt).toContain("Count open tasks");
  });
});

describe("denied tool calls", () => {
  const denial = (target?: string) => ({ tool: "Edit", ...(target ? { target } : {}) });

  it("are recorded from every agent, as tool and relative path", async () => {
    const planner = makeDeps({ planner: [ok(plan, 0.1, [denial("/work/package.json")])] });
    expect((await makePlanNode(planner.deps)(state())).denials).toEqual([{ tool: "Edit", path: "package.json" }]);

    const implementer = makeDeps({ implementer: [ok("x", 0.1, [denial("/work/.github/workflows/ci.yml")])] });
    const update = await makeImplementNode(implementer.deps)(state({ plan, denials: [{ tool: "Read", path: "earlier" }] }));
    expect(update.denials).toEqual([
      { tool: "Read", path: "earlier" },
      { tool: "Edit", path: ".github/workflows/ci.yml" },
    ]);

    const reviewer = makeDeps({ reviewer: [ok(approve, 0.1, [denial("/copy-1/app/src/a.ts")])] });
    expect((await makeReviewNode(reviewer.deps)(checked())).denials).toEqual([{ tool: "Edit", path: "app/src/a.ts" }]);
  });

  it("are recorded even when the agent fails", async () => {
    const { deps } = makeDeps({ implementer: [{ ...failed("max_turns"), denials: [denial("/work/package.json")] }] });
    const update = await makeImplementNode(deps)(state({ plan }));
    expect(update.denials).toEqual([{ tool: "Edit", path: "package.json" }]);
  });
});
