import assert from "node:assert/strict";
import { test } from "node:test";
import { count } from "../server/limits.ts";
import { biggestLoss } from "../server/losses.ts";
import type { Lot } from "../server/taxmaxi.ts";
import { most, sell, type Sale } from "../shared/sale.ts";

const lot = (units: number, cost: number, state: Lot["state"] = "taxable") => ({ units: String(units), cost_eur: String(cost), state }) as Lot;

test("a loss behind a gain is worth reaching only when it is bigger", () => {
  // At 10 € each: +20, then −50.
  assert.equal(biggestLoss([lot(10, 80), lot(10, 150)], 1000)?.loss, -3000);
  // At 10 € each: +50, then −20: nothing to gain from selling.
  assert.equal(biggestLoss([lot(10, 50), lot(10, 120)], 1000), null);
});

test("the sale stops at the last loss, before the gains after it", () => {
  const found = biggestLoss([lot(5, 100), lot(5, 10)], 1000);
  assert.equal(found?.units, 5);
  assert.equal(found?.loss, -5000);
});

test("a loss on coins held over a year doesn’t count", () => {
  assert.equal(biggestLoss([lot(10, 500, "tax_free")], 1000), null);
});

test("the limit is a cliff: the most that can go stays under it", () => {
  const sale = { id: "x", symbol: "SOL", wallet: "", units: 0, held: 14, step: 1, price: 16400, year: 2026, soFar: 74200, limit: 100000, refs: { price: "", soFar: "", limit: "" },
    lots: [{ units: 8, cost: 8 * 13120, state: "free", acquired: "" }, { units: 6, cost: 6 * 11850, state: "taxed", acquired: "" }] } satisfies Sale;
  assert.equal(most(sale), 13);
  assert.equal(sell(sale, 13).over, false);
  assert.equal(sell(sale, 14).over, true);
});

test("a visitor to the demo has only so many questions a day", () => {
  process.env.QUESTIONS_PER_VISITOR = "2";
  assert.equal(count("a", true), null);
  assert.equal(count("a", true), null);
  assert.equal(count("a", true), "limit_visitor");
  assert.equal(count("b", true), null);
});
