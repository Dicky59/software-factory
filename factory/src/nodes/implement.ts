import type { Deps } from "../deps.ts";
import { toDeniedCalls } from "../denials.ts";
import { checkPatch } from "../patch/check.ts";
import { implementerPrompt } from "../prompts.ts";
import { ROLES } from "../roles.ts";
import type { AttemptOutcome, AttemptRecord, FactoryState } from "../state.ts";

export const makeImplementNode = (deps: Deps) => async (state: FactoryState): Promise<Partial<FactoryState>> => {
  if (!state.plan?.feasible) throw new Error("implement called without a feasible plan");
  const attempt = state.attempt + 1;

  // Whatever happens below, nothing from an earlier attempt counts as checked.
  const base = { attempt, patch: "", patchChecked: false, copyDir: null, verify: null, review: null };
  const record = (outcome: AttemptOutcome): AttemptRecord[] => [...state.attempts, { attempt, outcome }];

  const result = await deps.run(ROLES.implementer, {
    prompt: implementerPrompt(state.issue, state.plan, state.feedback, deps.nonce),
    cwd: deps.workspace.dir,
  });
  const costs = { ...state.costs, implement: state.costs.implement + result.costUsd };
  const denials = [...state.denials, ...toDeniedCalls(result.denials, deps.workspace.dir)];

  if (!result.ok) {
    if (result.reason === "budget") {
      return { ...base, costs, denials, attempts: record("agent_failed"), failure: { stage: "implement", reason: "budget" } };
    }
    return {
      ...base, costs, denials, attempts: record("agent_failed"),
      feedback: `The implementer stopped without finishing (${result.reason}). Continue the work.`,
    };
  }

  const rejected = async (feedback: string): Promise<Partial<FactoryState>> => {
    await deps.workspace.reset();
    return { ...base, costs, denials, attempts: record("patch_rejected"), feedback };
  };

  let collected;
  try {
    collected = await deps.workspace.collectPatch();
  } catch (error) {
    return rejected(`The changes could not be read as a patch: ${(error as Error).message}`);
  }
  if (collected.bytes === 0) {
    return { ...base, costs, denials, attempts: record("empty_patch"), feedback: "No files were changed. Make the change." };
  }

  const check = checkPatch(collected.entries, collected.bytes);
  if (!check.ok) {
    return rejected(
      `The change was discarded because it broke the rules:\n${check.violations.join("\n")}\nStart again, changing only app/src and app/test.`,
    );
  }

  let copy;
  try {
    copy = await deps.workspace.cleanCopy(collected.patch);
  } catch (error) {
    return rejected(`The patch did not apply cleanly to the baseline: ${(error as Error).message}`);
  }
  return {
    ...base, costs, denials, attempts: record("implemented"), feedback: null,
    patch: collected.patch, patchChecked: true, copyDir: copy.dir,
  };
};
