/** Per-run ceilings. Unset fields are unlimited. */
export interface RunBudgetLimits {
  readonly maxTurns?: number;
  readonly maxTokens?: number;
  readonly maxCostUsd?: number;
}

export interface RunBudgetUsage {
  turns: number;
  requests: number;
  tokens: number;
  costUsd: number;
}

export interface RunBudgetSnapshot {
  limits: RunBudgetLimits;
  used: RunBudgetUsage;
  exhausted?: string;
}

export class BudgetExceededError extends Error {
  constructor(readonly limit: "turns" | "tokens" | "cost") {
    super(`run budget exhausted: ${limit}`);
    this.name = "BudgetExceededError";
  }
}

const checkLimit = (name: string, value: number | undefined): void => {
  if (value !== undefined && (!Number.isFinite(value) || value < 0)) throw new Error(`${name} must be a finite number >= 0`);
};

/**
 * Spend ceilings for one browser run. A wake must `beginTurn`, every model
 * request must `beforeRequest`, and every finished model message is
 * `charge`d. Token and cost ceilings stop the next request; usage is only
 * known after a response, so one request may overshoot them.
 */
export class RunBudget {
  readonly #limits: RunBudgetLimits;
  readonly #used: RunBudgetUsage = { turns: 0, requests: 0, tokens: 0, costUsd: 0 };

  constructor(limits: RunBudgetLimits = {}) {
    checkLimit("maxTurns", limits.maxTurns);
    checkLimit("maxTokens", limits.maxTokens);
    checkLimit("maxCostUsd", limits.maxCostUsd);
    this.#limits = Object.freeze({ ...limits });
  }

  /** The first exhausted ceiling, or undefined. Turns count as exhausted once all are used. */
  exhausted(): BudgetExceededError["limit"] | undefined {
    const { maxTurns, maxTokens, maxCostUsd } = this.#limits;
    if (maxTokens !== undefined && this.#used.tokens >= maxTokens) return "tokens";
    if (maxCostUsd !== undefined && this.#used.costUsd >= maxCostUsd) return "cost";
    if (maxTurns !== undefined && this.#used.turns >= maxTurns) return "turns";
    return undefined;
  }

  beginTurn(): void {
    const limit = this.exhausted();
    if (limit !== undefined) throw new BudgetExceededError(limit);
    this.#used.turns += 1;
  }

  beforeRequest(): void {
    const limit = this.exhausted();
    if (limit === "tokens" || limit === "cost") throw new BudgetExceededError(limit);
    this.#used.requests += 1;
  }

  charge(usage: { tokens: number; costUsd: number }): void {
    if (Number.isFinite(usage.tokens) && usage.tokens > 0) this.#used.tokens += usage.tokens;
    if (Number.isFinite(usage.costUsd) && usage.costUsd > 0) this.#used.costUsd += usage.costUsd;
  }

  snapshot(): RunBudgetSnapshot {
    const exhausted = this.exhausted();
    return { limits: { ...this.#limits }, used: { ...this.#used }, ...(exhausted === undefined ? {} : { exhausted }) };
  }
}
