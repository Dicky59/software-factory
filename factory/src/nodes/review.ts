import type { Deps } from "../deps.ts";
import { toDeniedCalls } from "../denials.ts";
import { findingsFeedback, reviewerPrompt } from "../prompts.ts";
import { isApproved } from "../routing.ts";
import { ROLES } from "../roles.ts";
import { updateLast, type FactoryState } from "../state.ts";

export const makeReviewNode = (deps: Deps) => async (state: FactoryState): Promise<Partial<FactoryState>> => {
  if (!state.plan?.feasible || !state.patchChecked || !state.copyDir) {
    throw new Error("review called before the patch check passed");
  }
  // A new session, in the clean copy: it never sees the implementer's files or its own summary.
  const result = await deps.run(ROLES.reviewer, {
    prompt: reviewerPrompt(state.issue, state.plan, state.patch, deps.nonce),
    cwd: state.copyDir,
  });
  const costs = { ...state.costs, review: state.costs.review + result.costUsd };
  const denials = [...state.denials, ...toDeniedCalls(result.denials, state.copyDir)];
  if (!result.ok) {
    return { costs, denials, failure: { stage: "review", reason: `reviewer_${result.reason}` } };
  }
  const review = result.output;
  const approved = isApproved(review);
  return {
    costs,
    denials,
    review,
    attempts: updateLast(state.attempts, {
      outcome: approved ? "approved" : "review_rejected",
      verdict: review.verdict,
    }),
    feedback: approved ? null : findingsFeedback(review),
  };
};
