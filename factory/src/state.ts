import { StateSchema } from "@langchain/langgraph";
import { z } from "zod";
import type { Plan, Review } from "./schemas.ts";
import type { VerifyResult } from "./verify/docker.ts";

export type Issue = { number: number; title: string; body: string };

export type AttemptOutcome =
  | "agent_failed"
  | "empty_patch"
  | "patch_rejected"
  | "implemented"
  | "verify_failed"
  | "verified"
  | "review_rejected"
  | "approved";

export type AttemptRecord = {
  attempt: number;
  outcome: AttemptOutcome;
  failedStep?: string;
  verdict?: Review["verdict"];
};

export type Failure = {
  stage: "plan" | "implement" | "verify" | "review" | "limits";
  /** Short and written by us. Never agent text, because summaries are public. */
  reason: string;
};

export type Costs = { plan: number; implement: number; review: number };

/** A tool call the sandbox refused: the tool and a relative path, nothing else. */
export type DeniedCall = { tool: string; path?: string };

export const State = new StateSchema({
  issue: z.custom<Issue>(),
  plan: z.custom<Plan | null>(),
  /** Implement attempts started so far. */
  attempt: z.number(),
  /** What the next implement attempt must fix. Untrusted: it can quote generated output. */
  feedback: z.custom<string | null>(),
  patch: z.string(),
  /** True only when `patch` passed the patch check and `copyDir` was built from it. */
  patchChecked: z.boolean(),
  /** Baseline plus exactly the checked patch. Verify and review work only here. */
  copyDir: z.custom<string | null>(),
  verify: z.custom<VerifyResult | null>(),
  review: z.custom<Review | null>(),
  attempts: z.custom<AttemptRecord[]>(),
  costs: z.custom<Costs>(),
  denials: z.custom<DeniedCall[]>(),
  failure: z.custom<Failure | null>(),
  result: z.enum(["running", "success", "failed"]),
});

export type FactoryState = typeof State.State;

export function initialState(issue: Issue): FactoryState {
  return {
    issue,
    plan: null,
    attempt: 0,
    feedback: null,
    patch: "",
    patchChecked: false,
    copyDir: null,
    verify: null,
    review: null,
    attempts: [],
    costs: { plan: 0, implement: 0, review: 0 },
    denials: [],
    failure: null,
    result: "running",
  };
}

/** `attempts` with the last record changed. */
export function updateLast(attempts: AttemptRecord[], change: Partial<AttemptRecord>): AttemptRecord[] {
  return attempts.map((record, index) => (index === attempts.length - 1 ? { ...record, ...change } : record));
}
