import type { Deps } from "../deps.ts";
import { plannerPrompt } from "../prompts.ts";
import { ROLES } from "../roles.ts";
import type { FactoryState } from "../state.ts";

export const makePlanNode = (deps: Deps) => async (state: FactoryState): Promise<Partial<FactoryState>> => {
  const result = await deps.run(ROLES.planner, {
    prompt: plannerPrompt(state.issue, deps.nonce),
    cwd: deps.workspace.dir,
  });
  const costs = { ...state.costs, plan: state.costs.plan + result.costUsd };
  if (!result.ok) return { costs, failure: { stage: "plan", reason: `planner_${result.reason}` } };
  return { costs, plan: result.output };
};
