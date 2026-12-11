import type { Deps } from "../deps.ts";
import { updateLast, type FactoryState } from "../state.ts";
import { VerifierError } from "../verify/docker.ts";

export const makeVerifyNode = (deps: Deps) => async (state: FactoryState): Promise<Partial<FactoryState>> => {
  // Second guard, besides the router: generated code only ever runs after the patch check.
  if (!state.patchChecked || !state.copyDir) {
    throw new Error("verify called before the patch check passed");
  }
  let result;
  try {
    result = await deps.verifier.run(state.copyDir);
  } catch (error) {
    if (error instanceof VerifierError) {
      return { verify: null, failure: { stage: "verify", reason: "verifier_unavailable" } };
    }
    throw error;
  }
  if (result.passed) {
    return { verify: result, attempts: updateLast(state.attempts, { outcome: "verified" }) };
  }
  const failed = result.steps.find((step) => !step.ok);
  return {
    verify: result,
    attempts: updateLast(state.attempts, { outcome: "verify_failed", failedStep: failed?.name }),
    feedback: `Step "${failed?.name}" failed. End of its log:\n${failed?.logTail ?? ""}`,
  };
};
