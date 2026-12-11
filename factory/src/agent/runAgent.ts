import type { IssueBudget } from "../budget.ts";
import type { Role } from "../roles.ts";
import { buildArgs, buildEnv, redact } from "./args.ts";
import { exec as realExec, type Exec } from "./exec.ts";
import { resolveClaude, type Command } from "./resolve.ts";
import { cliResultSchema, type CliResult } from "./result.ts";

export type FailureReason = "budget" | "max_turns" | "invalid_output" | "timeout" | "cli_error";

export type Denial = { tool: string; target?: string };

type Usage = { costUsd: number; turns: number; denials: Denial[] };

export type AgentResult<T> = Usage &
  ({ ok: true; output: T } | { ok: false; reason: FailureReason; message: string });

export type AgentDeps = {
  budget: IssueBudget;
  exec?: Exec;
  command?: Command;
  env?: NodeJS.ProcessEnv;
};

const NO_USAGE: Usage = { costUsd: 0, turns: 0, denials: [] };

function parseCliResult(stdout: string): CliResult | null {
  try {
    return cliResultSchema.parse(JSON.parse(stdout));
  } catch {
    return null;
  }
}

function toDenials(cli: CliResult): Denial[] {
  return (cli.permission_denials ?? []).map(({ tool_name, tool_input }) => {
    const input = (tool_input ?? {}) as Record<string, unknown>;
    const target = input.file_path ?? input.path;
    return { tool: tool_name, ...(typeof target === "string" ? { target } : {}) };
  });
}

/** The only way the factory calls Claude. Every call is a new session. */
export async function runAgent<T>(
  role: Role<T>,
  request: { prompt: string; cwd: string },
  { budget, exec = realExec, command, env = process.env }: AgentDeps,
): Promise<AgentResult<T>> {
  const secret = env.ANTHROPIC_API_KEY;
  const fail = (reason: FailureReason, message: string, usage: Usage): AgentResult<T> => ({
    ok: false,
    reason,
    message: redact(message, secret).slice(0, 2000),
    ...usage,
  });

  const cap = budget.capFor(role);
  if (cap === null) {
    return fail("budget", `Not enough budget left for the ${role.name}`, NO_USAGE);
  }
  if (!secret) return fail("cli_error", "ANTHROPIC_API_KEY is not set", NO_USAGE);

  try {
    command ??= resolveClaude();
  } catch (error) {
    return fail("cli_error", (error as Error).message, NO_USAGE);
  }

  const run = await exec({
    command,
    args: buildArgs(role, cap),
    stdin: request.prompt,
    cwd: request.cwd,
    env: buildEnv(env),
    timeoutMs: role.timeoutMs,
  });

  const cli = run.timedOut ? null : parseCliResult(run.stdout);
  // A call that started but reported no cost is charged its whole cap.
  const costUsd = cli?.total_cost_usd ?? (run.started ? cap : 0);
  budget.charge(costUsd);
  const usage: Usage = {
    costUsd,
    turns: cli?.num_turns ?? 0,
    denials: cli ? toDenials(cli) : [],
  };

  if (run.timedOut) return fail("timeout", `No result after ${role.timeoutMs} ms`, usage);
  if (!cli) {
    const clean = run.code === 0;
    return fail(
      clean ? "invalid_output" : "cli_error",
      `Exit code ${run.code}: ${run.stderr || run.stdout || "no output"}`,
      usage,
    );
  }

  const detail = cli.result || run.stderr || cli.subtype;
  if (cli.subtype === "error_max_turns") return fail("max_turns", detail, usage);
  if (cli.subtype === "error_max_budget_usd") return fail("budget", detail, usage);
  if (cli.subtype === "error_max_structured_output_retries") {
    return fail("invalid_output", detail, usage);
  }
  if (cli.is_error || cli.subtype !== "success" || run.code !== 0) {
    return fail("cli_error", detail, usage);
  }

  if (!role.schema) {
    if (!cli.result) return fail("invalid_output", "The agent returned no text", usage);
    return { ok: true, output: cli.result as T, ...usage };
  }
  const parsed = role.schema.safeParse(cli.structured_output);
  if (!parsed.success) return fail("invalid_output", parsed.error.message, usage);
  return { ok: true, output: parsed.data, ...usage };
}
