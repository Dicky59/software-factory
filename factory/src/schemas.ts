import { z } from "zod";

const text = z.string().min(1).max(2000);

/**
 * A plan is either feasible, with steps and criteria, or infeasible, with the reasons.
 * An infeasible plan ends the run before any code is written.
 */
export const planSchema = z
  .strictObject({
    feasible: z.boolean(),
    blockers: z.array(text),
    summary: text,
    steps: z.array(text),
    acceptanceCriteria: z.array(text),
  })
  .superRefine((plan, ctx) => {
    const problem = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (plan.feasible) {
      if (plan.blockers.length > 0) problem("blockers", "A feasible plan has no blockers");
      if (plan.steps.length === 0) problem("steps", "A feasible plan needs steps");
      if (plan.acceptanceCriteria.length === 0) problem("acceptanceCriteria", "A feasible plan needs acceptance criteria");
    } else if (plan.blockers.length === 0) {
      problem("blockers", "An infeasible plan must say what blocks it");
    }
  });

export const reviewSchema = z.strictObject({
  verdict: z.enum(["approve", "request_changes"]),
  /** False if any criterion differs from, weakens or omits an explicit requirement of the issue. */
  criteriaMatchIssue: z.boolean(),
  /** Every explicit requirement of the issue, each marked met only if the diff and tests show it. */
  requirements: z.array(z.strictObject({ requirement: text, met: z.boolean() })).min(1),
  findings: z.array(
    z.strictObject({
      severity: z.enum(["blocker", "major", "minor"]),
      file: z.string().optional(),
      message: text,
    }),
  ),
});

export type Plan = z.infer<typeof planSchema>;
export type Review = z.infer<typeof reviewSchema>;
