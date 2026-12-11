import { describe, expect, it } from "vitest";
import { LIMITS } from "../src/index.js";

describe("limits", () => {
  it("matches the phase 1 spec", () => {
    expect(LIMITS).toEqual({ maxAttempts: 3, maxBudgetUsd: 2, jobTimeoutMinutes: 30 });
  });
});
