import { z } from "zod";

const text = z.string().min(1);

export const planSchema = z.strictObject({
  summary: text,
  steps: z.array(text).min(1),
  acceptanceCriteria: z.array(text).min(1),
});

export const reviewSchema = z.strictObject({
  verdict: z.enum(["approve", "request_changes"]),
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
