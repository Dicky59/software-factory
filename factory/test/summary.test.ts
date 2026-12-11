import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { artifactPublisher } from "../src/publisher.ts";
import { initialState } from "../src/state.ts";
import { buildSummary, runSummarySchema } from "../src/summary.ts";
import { infeasiblePlan, issue, plan, requestChanges } from "./helpers.ts";

const dir = mkdtempSync(path.join(tmpdir(), "factory-summary-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const finished = {
  ...initialState({ ...issue, body: "SECRET BODY TEXT" }),
  attempt: 2,
  result: "failed" as const,
  failure: { stage: "review" as const, reason: "max_attempts_review_rejected" },
  attempts: [
    { attempt: 1, outcome: "verify_failed" as const, failedStep: "test" },
    { attempt: 2, outcome: "review_rejected" as const, verdict: "request_changes" as const },
  ],
  review: requestChanges,
  costs: { plan: 0.1, implement: 0.4, review: 0.05 },
  feedback: "LOG TAIL WITH PRIVATE DETAILS",
  patch: "PATCH TEXT",
};

describe("buildSummary", () => {
  it("has the fields the spec asks for", () => {
    const summary = buildSummary(finished, 1234);
    expect(summary).toEqual({
      issue: { number: 7, title: "Count open tasks" },
      result: "failed",
      failure: finished.failure,
      attempts: 2,
      attemptLog: finished.attempts,
      costUsd: { plan: 0.1, implement: 0.4, review: 0.05, total: expect.closeTo(0.55) },
      durationMs: 1234,
      reviewFindings: requestChanges.findings,
      acceptanceCriteria: [],
      blockers: [],
      deniedToolCalls: [],
    });
  });

  it("records the acceptance criteria, blockers and denied calls", () => {
    const summary = buildSummary(
      {
        ...finished,
        plan: infeasiblePlan,
        denials: [{ tool: "Edit", path: "package.json" }, { tool: "Read" }],
      },
      1,
    );
    expect(summary.blockers).toEqual(infeasiblePlan.blockers);
    expect(summary.acceptanceCriteria).toEqual([]);
    expect(summary.deniedToolCalls).toEqual([{ tool: "Edit", path: "package.json" }, { tool: "Read" }]);

    const feasible = buildSummary({ ...finished, plan }, 1);
    expect(feasible.acceptanceCriteria).toEqual(plan.acceptanceCriteria);
    expect(feasible.blockers).toEqual([]);
  });

  it("caps the number of denied calls", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ tool: "Edit", path: `f${i}` }));
    expect(buildSummary({ ...finished, denials: many }, 1).deniedToolCalls).toHaveLength(50);
  });

  it("contains no issue body, patch or log text", () => {
    const text = JSON.stringify(buildSummary(finished, 1));
    for (const secret of ["SECRET BODY", "PRIVATE DETAILS", "PATCH TEXT"]) expect(text).not.toContain(secret);
  });

  it("rejects fields the schema does not know", () => {
    expect(() => runSummarySchema.parse({ ...buildSummary(finished, 1), logs: "x" })).toThrow();
  });
});

describe("artifactPublisher", () => {
  const publisher = artifactPublisher({ runsDir: path.join(dir, "runs"), outDir: path.join(dir, "out") });

  it("writes the patch and summary on success", async () => {
    const summary = buildSummary({ ...finished, result: "success", failure: null }, 5);
    await publisher.publish({ issue, patch: "PATCH TEXT", summary });
    expect(readFileSync(path.join(dir, "out/issue-7.patch"), "utf8")).toBe("PATCH TEXT");
    expect(JSON.parse(readFileSync(path.join(dir, "runs/issue-7.json"), "utf8")).result).toBe("success");
  });

  it("writes only the summary on failure", async () => {
    await publisher.recordFailure({ issue: { ...issue, number: 8 }, summary: buildSummary(finished, 5) });
    expect(JSON.parse(readFileSync(path.join(dir, "runs/issue-8.json"), "utf8")).result).toBe("failed");
  });

  it("refuses to write a summary that does not match the schema", async () => {
    await expect(publisher.recordFailure({ issue, summary: { bogus: true } as never })).rejects.toThrow();
  });
});
