import { z } from "zod";

/** The `--output-format json` object. Only the fields the factory relies on. */
export const cliResultSchema = z.looseObject({
  type: z.literal("result"),
  subtype: z.string(),
  is_error: z.boolean(),
  total_cost_usd: z.number().nonnegative(),
  num_turns: z.number().optional(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  permission_denials: z
    .array(z.looseObject({ tool_name: z.string(), tool_input: z.unknown().optional() }))
    .optional(),
});

export type CliResult = z.infer<typeof cliResultSchema>;
