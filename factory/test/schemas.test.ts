import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { planSchema, reviewSchema } from "../src/schemas.ts";
import { approve, infeasiblePlan, plan } from "./helpers.ts";

const prompt = (name: string) => readFileSync(fileURLToPath(new URL(`../prompts/${name}.md`, import.meta.url)), "utf8");

describe("planSchema", () => {
  it("accepts a feasible plan and an infeasible one", () => {
    expect(planSchema.safeParse(plan).success).toBe(true);
    expect(planSchema.safeParse(infeasiblePlan).success).toBe(true);
  });

  it.each([
    ["a feasible plan with blockers", { ...plan, blockers: ["x"] }],
    ["a feasible plan with no steps", { ...plan, steps: [] }],
    ["a feasible plan with no criteria", { ...plan, acceptanceCriteria: [] }],
    ["an infeasible plan with no blockers", { ...infeasiblePlan, blockers: [] }],
    ["a plan without the feasible flag", { summary: "s", steps: ["a"], acceptanceCriteria: ["c"] }],
    ["a plan with an extra field", { ...plan, note: "x" }],
    ["a blocker of zero length", { ...infeasiblePlan, blockers: [""] }],
  ])("rejects %s", (_name, value) => {
    expect(planSchema.safeParse(value).success).toBe(false);
  });
});

describe("reviewSchema", () => {
  it("accepts a full review", () => {
    expect(reviewSchema.safeParse(approve).success).toBe(true);
  });

  it.each([
    ["no requirements listed", { ...approve, requirements: [] }],
    ["no criteriaMatchIssue", { verdict: "approve", requirements: approve.requirements, findings: [] }],
    ["an unknown severity", { ...approve, findings: [{ severity: "fatal", message: "x" }] }],
  ])("rejects %s", (_name, value) => {
    expect(reviewSchema.safeParse(value).success).toBe(false);
  });
});

describe("prompts", () => {
  it("the planner is no longer told to plan what is possible", () => {
    const text = prompt("planner").toLowerCase();
    expect(text).not.toContain("plan what is possible");
    expect(text).not.toContain("what is possible");
    expect(text).toContain("`feasible`");
    expect(text).toContain("do not plan a substitute");
    expect(text).toContain("restate every explicit requirement");
  });

  it("the reviewer judges against the original issue", () => {
    const text = prompt("reviewer").toLowerCase();
    expect(text).toContain("the original issue is the authority");
    expect(text).toContain("`criteriamatchissue`");
    expect(text).toContain("`requirements`");
    expect(text).toContain("stand-in");
    expect(text).toContain("`blocker`");
  });
});
