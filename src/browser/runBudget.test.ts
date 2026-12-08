import assert from "node:assert/strict";
import test from "node:test";

import { BudgetExceededError, RunBudget } from "./runBudget.js";

test("the turn ceiling refuses the next wake, not the current one", () => {
  const budget = new RunBudget({ maxTurns: 2 });
  budget.beginTurn();
  budget.beforeRequest();
  budget.beginTurn();
  budget.beforeRequest();
  assert.throws(() => budget.beginTurn(), (error) => error instanceof BudgetExceededError && error.limit === "turns");
  assert.deepEqual(budget.snapshot(), { limits: { maxTurns: 2 }, used: { turns: 2, requests: 2, tokens: 0, costUsd: 0 }, exhausted: "turns" });
});

test("token and cost ceilings stop the next request and the next turn", () => {
  const tokens = new RunBudget({ maxTokens: 100 });
  tokens.beginTurn();
  tokens.beforeRequest();
  tokens.charge({ tokens: 120, costUsd: 0 });
  assert.throws(() => tokens.beforeRequest(), /tokens/u);
  assert.throws(() => tokens.beginTurn(), /tokens/u);

  const cost = new RunBudget({ maxCostUsd: 0.01 });
  cost.beginTurn();
  cost.charge({ tokens: 10, costUsd: 0.004 });
  cost.beforeRequest();
  cost.charge({ tokens: 10, costUsd: 0.007 });
  assert.throws(() => cost.beforeRequest(), /cost/u);
  assert.equal(cost.snapshot().used.tokens, 20);
});

test("limits must be finite and non-negative; bad usage numbers are ignored", () => {
  assert.throws(() => new RunBudget({ maxTokens: -1 }), /maxTokens/u);
  assert.throws(() => new RunBudget({ maxCostUsd: Number.NaN }), /maxCostUsd/u);
  const budget = new RunBudget();
  budget.charge({ tokens: Number.NaN, costUsd: -5 });
  assert.deepEqual(budget.snapshot().used, { turns: 0, requests: 0, tokens: 0, costUsd: 0 });
});
