import { LIMITS } from "./index.ts";
import type { Review } from "./schemas.ts";
import type { FactoryState } from "./state.ts";

/** Approval needs both the verdict and no serious finding. The verdict alone is not trusted. */
export function isApproved(review: Review): boolean {
  return review.verdict === "approve" && !review.findings.some((f) => f.severity !== "minor");
}

const retryOrFail = (state: FactoryState) =>
  state.attempt >= LIMITS.maxAttempts ? "fail" : "implement";

export const afterPlan = (state: FactoryState) => (state.failure ? "fail" : "implement");

export const afterImplement = (state: FactoryState) => {
  if (state.failure) return "fail";
  // Verify is reachable only through a patch that passed the check.
  return state.patchChecked && state.copyDir ? "verification" : retryOrFail(state);
};

export const afterVerify = (state: FactoryState) => {
  if (state.failure) return "fail";
  return state.verify?.passed ? "reviewing" : retryOrFail(state);
};

export const afterReview = (state: FactoryState) => {
  if (state.failure) return "fail";
  return state.review && isApproved(state.review) ? "publish" : retryOrFail(state);
};
