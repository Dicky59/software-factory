import type { AgentResult } from "./agent/runAgent.ts";
import type { Role } from "./roles.ts";
import type { RunSummary } from "./summary.ts";
import type { Issue } from "./state.ts";
import type { Verifier } from "./verify/docker.ts";
import type { Workspace } from "./workspace.ts";
import type { Nonce } from "./prompts.ts";

export type RunRole = <T>(role: Role<T>, request: { prompt: string; cwd: string }) => Promise<AgentResult<T>>;

/** Writes the results. Locally that is files; the GitHub job in milestone 5 reads them. */
export interface Publisher {
  publish(input: { issue: Issue; patch: string; summary: RunSummary }): Promise<void>;
  recordFailure(input: { issue: Issue; summary: RunSummary }): Promise<void>;
}

export type Deps = {
  run: RunRole;
  workspace: Workspace;
  verifier: Verifier;
  publisher: Publisher;
  startedAt: number;
  now: () => number;
  nonce?: Nonce;
};
