import { vi } from "vitest";
import type { AgentResult, Denial } from "../src/agent/runAgent.ts";
import type { Deps, Publisher } from "../src/deps.ts";
import type { PatchEntry } from "../src/patch/check.ts";
import type { Plan, Review } from "../src/schemas.ts";
import type { Issue } from "../src/state.ts";
import type { VerifyResult, Verifier } from "../src/verify/docker.ts";
import type { CollectedPatch, Workspace } from "../src/workspace.ts";

export const issue: Issue = { number: 7, title: "Count open tasks", body: "Show how many are open." };
export const plan: Plan = {
  feasible: true, blockers: [], summary: "s", steps: ["a"], acceptanceCriteria: ["shows the count"],
};
export const infeasiblePlan: Plan = {
  feasible: false,
  blockers: ["Needs the date-fns dependency, which agents cannot add"],
  summary: "Cannot be done as written",
  steps: [],
  acceptanceCriteria: [],
};
const met = [{ requirement: "shows the count", met: true }];
export const approve: Review = { verdict: "approve", criteriaMatchIssue: true, requirements: met, findings: [] };
export const requestChanges: Review = {
  verdict: "request_changes",
  criteriaMatchIssue: true,
  requirements: met,
  findings: [{ severity: "major", file: "app/src/x.ts", message: "wrong count" }],
};
/** The reviewer says "approve" but an explicit requirement of the issue is not met. */
export const approveWithUnmetRequirement: Review = {
  ...approve,
  requirements: [...met, { requirement: "Add the date-fns package", met: false }],
};

export const ok = <T>(output: T, costUsd = 0.1, denials: Denial[] = []): AgentResult<T> => ({
  ok: true, output, costUsd, turns: 1, denials,
});
export const failed = (reason: "budget" | "max_turns" | "invalid_output" | "timeout" | "cli_error", costUsd = 0.1): AgentResult<never> => ({
  ok: false, reason, message: "agent said something private", costUsd, turns: 1, denials: [],
});

export const entry = (status: string, path: string, oldMode = "100644", newMode = "100644"): PatchEntry => ({
  status, oldMode, newMode, paths: [path],
});

export const goodPatch = (n = 1): CollectedPatch => ({
  patch: `diff --git a/app/src/f${n}.ts b/app/src/f${n}.ts\n+x\n`,
  entries: [entry("A", `app/src/f${n}.ts`, "000000")],
  bytes: 60,
});

export const emptyPatch: CollectedPatch = { patch: "", entries: [], bytes: 0 };

export const passing: VerifyResult = {
  passed: true,
  steps: ["lint", "typecheck", "test", "build"].map((name) => ({ name, ok: true, logTail: "" })),
};
export const failing = (step = "test", logTail = "1 failed"): VerifyResult => ({
  passed: false,
  steps: [{ name: step, ok: false, logTail }],
});

type Script = {
  planner?: AgentResult<Plan>[];
  implementer?: AgentResult<string>[];
  reviewer?: AgentResult<Review>[];
  patches?: (CollectedPatch | Error)[];
  verifies?: (VerifyResult | Error)[];
};

/** Fakes for everything outside the graph. Calls are recorded in order in `events`. */
export function makeDeps(script: Script = {}) {
  const queues = {
    planner: [...(script.planner ?? [ok(plan)])],
    implementer: [...(script.implementer ?? Array.from({ length: 5 }, () => ok("did it")))],
    reviewer: [...(script.reviewer ?? [ok(approve)])],
  };
  const patches = [...(script.patches ?? Array.from({ length: 5 }, (_, i) => goodPatch(i + 1)))];
  const verifies = [...(script.verifies ?? [passing])];
  const events: string[] = [];
  const calls: { role: string; cwd: string; prompt: string }[] = [];
  let copies = 0;

  const workspace: Workspace = {
    dir: "/work",
    baseDir: "/base",
    baseline: "abc",
    collectPatch: vi.fn(async () => {
      events.push("collect");
      const next = patches.shift();
      if (!next) throw new Error("no more scripted patches");
      if (next instanceof Error) throw next;
      return next;
    }),
    reset: vi.fn(async () => {
      events.push("reset");
    }),
    cleanCopy: vi.fn(async () => {
      events.push("cleanCopy");
      return { dir: `/copy-${++copies}` };
    }),
    dispose: vi.fn(async () => {}),
  };
  const verifier: Verifier = {
    run: vi.fn(async () => {
      events.push("verify");
      const next = verifies.length > 1 ? verifies.shift() : verifies[0];
      if (!next) throw new Error("no more scripted verifies");
      if (next instanceof Error) throw next;
      return next;
    }),
  };
  const publisher: Publisher = {
    publish: vi.fn(async () => {
      events.push("publish");
    }),
    recordFailure: vi.fn(async () => {
      events.push("recordFailure");
    }),
  };
  const run = vi.fn(async (role: { name: string }, request: { prompt: string; cwd: string }) => {
    events.push(role.name);
    calls.push({ role: role.name, ...request });
    const queue = queues[role.name as keyof typeof queues] as unknown[];
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (!next) throw new Error(`no scripted result for ${role.name}`);
    return next;
  });

  const deps: Deps = {
    run: run as unknown as Deps["run"],
    workspace,
    verifier,
    publisher,
    startedAt: 1000,
    now: () => 4000,
    nonce: () => "NONCE",
  };
  return { deps, events, calls, workspace, verifier, publisher };
}
