import { describe, expect, it } from "vitest";
import { LIMITS } from "../src/index.ts";
import { afterImplement, afterPlan, afterReview, afterVerify, isApproved } from "../src/routing.ts";
import { initialState } from "../src/state.ts";
import { approve, approveWithUnmetRequirement, failing, infeasiblePlan, issue, passing, plan, requestChanges } from "./helpers.ts";

const state = (change: object = {}) => ({ ...initialState(issue), ...change });
const last = LIMITS.maxAttempts;

describe("afterPlan", () => {
  it("goes on with a feasible plan", () => {
    expect(afterPlan(state({ plan }))).toBe("implement");
  });

  it("fails if the planner failed", () => {
    expect(afterPlan(state({ failure: { stage: "plan", reason: "x" } }))).toBe("fail");
    expect(afterPlan(state({ plan: null }))).toBe("fail");
  });

  it("fails on an infeasible plan even if nothing recorded a failure", () => {
    expect(afterPlan(state({ plan: infeasiblePlan, failure: null }))).toBe("fail");
  });
});

describe("afterImplement", () => {
  const checked = { patchChecked: true, copyDir: "/copy" };

  it("verifies only a checked patch with a clean copy", () => {
    expect(afterImplement(state({ ...checked, attempt: 1 }))).toBe("verification");
    expect(afterImplement(state({ patchChecked: true, copyDir: null, attempt: 1 }))).toBe("implement");
    expect(afterImplement(state({ patchChecked: false, copyDir: "/copy", attempt: 1 }))).toBe("implement");
  });

  it("retries an unchecked patch until the last attempt, then fails", () => {
    expect(afterImplement(state({ attempt: last - 1 }))).toBe("implement");
    expect(afterImplement(state({ attempt: last }))).toBe("fail");
  });

  it("fails on a hard failure whatever else is set", () => {
    expect(afterImplement(state({ ...checked, attempt: 1, failure: { stage: "implement", reason: "budget" } }))).toBe("fail");
  });
});

describe("afterVerify", () => {
  it("reviews a pass", () => {
    expect(afterVerify(state({ verify: passing, attempt: last }))).toBe("reviewing");
  });

  it("retries a failure until the last attempt, then fails", () => {
    expect(afterVerify(state({ verify: failing(), attempt: 1 }))).toBe("implement");
    expect(afterVerify(state({ verify: failing(), attempt: last }))).toBe("fail");
  });

  it("fails when verification could not run", () => {
    expect(afterVerify(state({ verify: null, attempt: 1, failure: { stage: "verify", reason: "verifier_unavailable" } }))).toBe("fail");
  });
});

describe("afterReview", () => {
  it("publishes an approval", () => {
    expect(afterReview(state({ review: approve, attempt: last }))).toBe("publish");
  });

  it("retries a rejection until the last attempt, then fails", () => {
    expect(afterReview(state({ review: requestChanges, attempt: 2 }))).toBe("implement");
    expect(afterReview(state({ review: requestChanges, attempt: last }))).toBe("fail");
  });

  it("does not trust an approval that carries a blocker or major finding", () => {
    for (const severity of ["blocker", "major"] as const) {
      const review = { ...approve, findings: [{ severity, message: "bad" }] };
      expect(isApproved(review)).toBe(false);
      expect(afterReview(state({ review, attempt: 1 }))).toBe("implement");
    }
  });

  it("does not trust an approval while an explicit requirement of the issue is unmet", () => {
    expect(isApproved(approveWithUnmetRequirement)).toBe(false);
    expect(afterReview(state({ review: approveWithUnmetRequirement, attempt: 1 }))).toBe("implement");
    expect(afterReview(state({ review: approveWithUnmetRequirement, attempt: last }))).toBe("fail");
  });

  it("does not trust an approval when the criteria differ from the issue", () => {
    const review = { ...approve, criteriaMatchIssue: false };
    expect(isApproved(review)).toBe(false);
    expect(afterReview(state({ review, attempt: 1 }))).toBe("implement");
  });

  it("accepts an approval with only minor findings", () => {
    expect(isApproved({ ...approve, findings: [{ severity: "minor", message: "nit" }] })).toBe(true);
  });

  it("fails when the reviewer failed", () => {
    expect(afterReview(state({ review: null, failure: { stage: "review", reason: "reviewer_budget" } }))).toBe("fail");
  });
});
