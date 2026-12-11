import { LIMITS } from "./index.ts";

/** Below this a call cannot do useful work, so nothing is spawned. */
export const MIN_CALL_USD = 0.05;

/** Rounds down to 1/10000 USD, which also hides float noise such as 0.6000000000000001. */
const floor = (usd: number) => Math.floor(usd * 10_000 + 1e-6) / 10_000;

export class IssueBudget {
  readonly totalUsd: number;
  #spentUsd = 0;

  constructor(totalUsd: number = LIMITS.maxBudgetUsd) {
    this.totalUsd = totalUsd;
  }

  get spentUsd(): number {
    return this.#spentUsd;
  }

  get remainingUsd(): number {
    return Math.max(0, this.totalUsd - this.#spentUsd);
  }

  /** The `--max-budget-usd` for the next call, or null if it must not run. */
  capFor(role: { capUsd: number; reserveUsd: number }): number | null {
    const cap = floor(Math.min(role.capUsd, this.remainingUsd - role.reserveUsd));
    return cap >= MIN_CALL_USD ? cap : null;
  }

  charge(usd: number): void {
    this.#spentUsd += usd;
  }
}
