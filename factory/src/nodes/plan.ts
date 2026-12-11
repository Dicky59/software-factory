import type { Deps } from "../deps.ts";
import { toDeniedCalls } from "../denials.ts";
import { plannerPrompt } from "../prompts.ts";
import { ROLES } from "../roles.ts";
import type { FactoryState } from "../state.ts";

export const makePlanNode = (deps: Deps) => async (state: FactoryState): Promise<Partial<FactoryState>> => {
  const result = await deps.run(ROLES.planner, {
    prompt: plannerPrompt(state.issue, deps.nonce),
    cwd: deps.workspace.dir,
  });
  const costs = { ...state.costs, plan: state.costs.plan + result.costUsd };
  const denials = [...state.denials, ...toDeniedCalls(result.denials, deps.workspace.dir)];
  if (!result.ok) return { costs, denials, failure: { stage: "plan", reason: `planner_${result.reason}` } };
  // Kept either way: the summary reports the blockers. An infeasible plan is never implemented.
  if (!result.output.feasible) {
    return { costs, denials, plan: result.output, failure: { stage: "plan", reason: "infeasible" } };
  }
  return { costs, denials, plan: result.output };
};
