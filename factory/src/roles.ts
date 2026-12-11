import { fileURLToPath } from "node:url";
import type { z } from "zod";
import { planSchema, reviewSchema, type Plan, type Review } from "./schemas.ts";

export type Role<T> = {
  name: string;
  model: string;
  tools: readonly string[];
  /** Permission rules that pre-approve edits. Everything else is denied by dontAsk. */
  editRules: readonly string[];
  maxTurns: number;
  capUsd: number;
  /** Part of the issue budget this role must leave for a later one. */
  reserveUsd: number;
  timeoutMs: number;
  promptFile: string;
  /** Without a schema the output is the agent's final text. */
  schema?: z.ZodType<T>;
};

const MODEL = "claude-sonnet-5-5";
const READ_TOOLS = ["Read", "Glob", "Grep"] as const;
const MINUTE = 60_000;

const promptFile = (name: string) =>
  fileURLToPath(new URL(`../prompts/${name}.md`, import.meta.url));

const planner: Role<Plan> = {
  name: "planner",
  model: MODEL,
  tools: READ_TOOLS,
  editRules: [],
  maxTurns: 20,
  capUsd: 0.4,
  reserveUsd: 0,
  timeoutMs: 5 * MINUTE,
  promptFile: promptFile("planner"),
  schema: planSchema,
};

const reviewer: Role<Review> = {
  name: "reviewer",
  model: MODEL,
  tools: READ_TOOLS,
  editRules: [],
  maxTurns: 20,
  capUsd: 0.4,
  reserveUsd: 0,
  timeoutMs: 5 * MINUTE,
  promptFile: promptFile("reviewer"),
  schema: reviewSchema,
};

const implementer: Role<string> = {
  name: "implementer",
  model: MODEL,
  tools: [...READ_TOOLS, "Edit", "Write"],
  editRules: ["Edit(app/src/**)", "Edit(app/test/**)"],
  maxTurns: 50,
  capUsd: 1,
  // A finished attempt must always be reviewable.
  reserveUsd: reviewer.capUsd,
  timeoutMs: 10 * MINUTE,
  promptFile: promptFile("implementer"),
};

export const ROLES = { planner, implementer, reviewer };
