import type { Deps } from "../deps.ts";
import type { FactoryState } from "../state.ts";
import { buildSummary } from "../summary.ts";

const STAGE_OF_LAST: Record<string, "implement" | "verify" | "review"> = {
  verify_failed: "verify",
  review_rejected: "review",
};

export const makeFailNode = (deps: Deps) => async (state: FactoryState): Promise<Partial<FactoryState>> => {
  const last = state.attempts.at(-1)?.outcome ?? "none";
  const failure = state.failure ?? {
    stage: STAGE_OF_LAST[last] ?? "implement",
    reason: `max_attempts_${last}`,
  };
  const failed = { ...state, failure, result: "failed" as const };
  await deps.publisher.recordFailure({
    issue: state.issue,
    summary: buildSummary(failed, deps.now() - deps.startedAt),
  });
  return { failure, result: "failed" };
};
