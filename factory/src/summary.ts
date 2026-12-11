import { z } from "zod";
import { reviewSchema } from "./schemas.ts";
import type { FactoryState } from "./state.ts";

const MAX_DENIALS = 50;

const outcome = z.enum([
  "agent_failed", "empty_patch", "patch_rejected", "implemented",
  "verify_failed", "verified", "review_rejected", "approved",
]);

export const runSummarySchema = z.strictObject({
  issue: z.strictObject({ number: z.number().int(), title: z.string() }),
  result: z.enum(["success", "failed"]),
  failure: z
    .strictObject({
      stage: z.enum(["plan", "implement", "verify", "review", "limits"]),
      reason: z.string(),
    })
    .nullable(),
  attempts: z.number().int(),
  attemptLog: z.array(
    z.strictObject({
      attempt: z.number().int(),
      outcome,
      failedStep: z.string().optional(),
      verdict: z.enum(["approve", "request_changes"]).optional(),
    }),
  ),
  costUsd: z.strictObject({
    plan: z.number(),
    implement: z.number(),
    review: z.number(),
    total: z.number(),
  }),
  durationMs: z.number(),
  reviewFindings: reviewSchema.shape.findings,
  acceptanceCriteria: z.array(z.string()),
  /** Why the planner called the issue infeasible. Empty otherwise. */
  blockers: z.array(z.string()),
  /** Tool calls the sandbox refused, as tool and relative path only. */
  deniedToolCalls: z.array(z.strictObject({ tool: z.string(), path: z.string().optional() })).max(MAX_DENIALS),
});

export type RunSummary = z.infer<typeof runSummarySchema>;

/** No logs and no issue body: the summary is committed to a public repository. Paths are relative. */
export function buildSummary(state: FactoryState, durationMs: number): RunSummary {
  const { plan, implement, review } = state.costs;
  return runSummarySchema.parse({
    issue: { number: state.issue.number, title: state.issue.title },
    result: state.result === "success" ? "success" : "failed",
    failure: state.failure,
    attempts: state.attempt,
    attemptLog: state.attempts,
    costUsd: { plan, implement, review, total: plan + implement + review },
    durationMs,
    reviewFindings: state.review?.findings ?? [],
    acceptanceCriteria: state.plan?.acceptanceCriteria ?? [],
    blockers: state.plan?.blockers ?? [],
    deniedToolCalls: state.denials.slice(0, MAX_DENIALS),
  });
}
