import { describe, expect, it } from "vitest";
import { IssueBudget } from "../src/budget.ts";
import { ROLES } from "../src/roles.ts";

const { planner, implementer, reviewer } = ROLES;

const spent = (usd: number) => {
  const budget = new IssueBudget();
  budget.charge(usd);
  return budget;
};

describe("IssueBudget", () => {
  it("starts with the issue limit and gives each role its cap", () => {
    const budget = new IssueBudget();
    expect(budget.remainingUsd).toBe(2);
    expect(budget.capFor(planner)).toBe(0.4);
    expect(budget.capFor(implementer)).toBe(1);
    expect(budget.capFor(reviewer)).toBe(0.4);
  });

  it("clamps a cap to what is left", () => {
    expect(spent(1.75).capFor(reviewer)).toBe(0.25);
  });

  it("reserves the reviewer's cap when clamping the implementer", () => {
    const budget = spent(1);
    const cap = budget.capFor(implementer)!;
    expect(cap).toBe(0.6);

    budget.charge(cap);
    expect(budget.capFor(reviewer)).toBe(reviewer.capUsd);
  });

  it("does not start an implementer that would eat the review", () => {
    const budget = spent(1.6);
    expect(budget.capFor(implementer)).toBeNull();
    expect(budget.capFor(reviewer)).toBe(0.4);
  });

  it("refuses calls below the minimum and never goes negative", () => {
    expect(spent(1.96).capFor(reviewer)).toBeNull();
    expect(spent(2.5).remainingUsd).toBe(0);
  });
});
