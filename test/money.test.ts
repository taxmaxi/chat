import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { config } from "../server/config.ts";
import { costOf, count, spend, spent } from "../server/limits.ts";
import { biggestLoss } from "../server/losses.ts";
import type { Lot } from "../server/taxmaxi.ts";
import { most, sell, type Sale } from "../shared/sale.ts";

// A store of its own: the day's dollars spent here are nobody's.
process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), "chat-")), "store.json");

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

test("a year that isn’t bought still says where it stands against the limit", async () => {
  const { change } = await import("../server/store.ts");
  const { toolsFor } = await import("../server/tools.ts");
  change((s) => {
    for (const id of ["t", "u"]) s.sessions[id] = { grant: { access: "a", refresh: "r", expires: Date.now() + 3_600_000 } };
  });
  const year = new Date().getFullYear();
  const sale = { kind: "disposal", asset: "x", symbol: "SOL", amount: "2", treatment: "taxable", result_eur: "687.79", value_eur: "700", provisional: false, cause_said: "", price_source: "coingecko_market", assumed_keys: null };
  const answers: Record<string, unknown> = {
    "/holdings": { day: `${year}-12-15`, coins: [], year_so_far_eur: "687.79", limit_eur: "1000" },
    "/wallets": { wallets: [] },
    "/reports": { years: [{ year, running: true, ready: false, taxable_eur: "0", lines: 3, figures: null, figures_withheld: "year_not_bought" }] },
    "/transactions": { transactions: [{ id: "t", wallet: "", chain: "solana", time: `${year}-05-14T10:00:00Z`, kind: "swap", movements: [], legs: [sale], question: null, value_eur: "700" }], total: 1, next: "" },
  };
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => Response.json(answers[new URL(String(url)).pathname.replace("/api/v1", "")] ?? { data: [] });
  try {
    const tools = toolsFor("t") as unknown as Record<string, { execute: (input: object, options: object) => Promise<{ data: never; sources: Record<string, { title: string }> }> }>;
    const asked = JSON.stringify(await tools.tax_year.execute({ year }, { toolCallId: "1", messages: [] }));
    assert.match(asked, /gains_less_losses_so_far":"\[687\.79/);
    assert.match(asked, /"number_of_sales":1/);
    // No picture of the coin anywhere: its first letter.
    assert.match(asked, /"logo":"letter:S"/);
    assert.doesNotMatch(asked, /year_not_bought|Staking and other income in/);
    answers["/reports"] = { years: [{ year: year - 1, running: false, ready: false, taxable_eur: "1228.01", lines: 3, figures: null, figures_withheld: "year_not_bought" }] };
    const others = toolsFor("u") as unknown as typeof tools;
    const before = JSON.stringify(await others.tax_year.execute({ year: year - 1 }, { toolCallId: "3", messages: [] }));
    assert.match(before, /taxable_amount_not_the_tax":"1,228\.01/);
    assert.match(before, /"number_of_sales":1/);
    assert.doesNotMatch(before, /year_not_bought|Gains in/);
    const room = JSON.stringify(await tools.get_under_limit.execute({}, { toolCallId: "2", messages: [] }));
    assert.match(room, /less than 312\.21/);
  } finally {
    globalThis.fetch = real;
    change((s) => {
      delete s.sessions.t;
      delete s.sessions.u;
    });
  }
});

test("a day stops at its dollars, however few the questions", () => {
  process.env.DOLLARS_PER_DAY = String(spent() + 1);
  assert.equal(count("someone new", true), null);
  // Claude's price for a first question: instructions and books written to its cache, 400 tokens said.
  assert.equal(costOf({ fresh: 6, cached: 3_440, written: 4_640, out: 400 }).toFixed(3), "0.032");
  spend(config.dollarsPerDay);
  assert.equal(count("someone else", true), "limit_day");
  delete process.env.DOLLARS_PER_DAY;
});
