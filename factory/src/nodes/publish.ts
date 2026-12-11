import type { Deps } from "../deps.ts";
import type { FactoryState } from "../state.ts";
import { buildSummary } from "../summary.ts";

export const makePublishNode = (deps: Deps) => async (state: FactoryState): Promise<Partial<FactoryState>> => {
  if (!state.patchChecked || !state.review) throw new Error("publish called before verify and review passed");
  const done = { ...state, result: "success" as const };
  await deps.publisher.publish({
    issue: state.issue,
    patch: state.patch,
    summary: buildSummary(done, deps.now() - deps.startedAt),
  });
  return { result: "success" };
};
