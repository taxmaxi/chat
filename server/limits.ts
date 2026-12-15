import { config } from "./config.ts";
import { change, read } from "./store.ts";

// Every question costs money, so a day has only so many, and only so many
// dollars. The questions are counted in memory, where a restart starts the
// day over; the dollars are kept in the store, where it doesn't.

let today = "";
let all = 0;
const asked = new Map<string, number>();
const now = () => new Date().toISOString().slice(0, 10);

/** Counts a question, or says which limit is reached. */
export function count(visitor: string, demo: boolean): "limit_visitor" | "limit_day" | null {
  const day = now();
  if (day !== today) {
    today = day;
    all = 0;
    asked.clear();
  }
  if (all >= config.perDay || spent() >= config.dollarsPerDay) return "limit_day";
  const who = `${demo ? "demo" : "own"} ${visitor}`;
  const mine = asked.get(who) ?? 0;
  if (mine >= (demo ? config.perVisitor : config.perConnected)) return "limit_visitor";
  all++;
  asked.set(who, mine + 1);
  return null;
}

/** Dollars spent today. */
export function spent(): number {
  const last = read().spent;
  return last?.day === now() ? last.dollars : 0;
}

/** Books what Claude cost. */
export function spend(dollars: number) {
  const sum = spent() + dollars;
  change((store) => {
    store.spent = { day: now(), dollars: sum };
  });
}

// Claude Opus 5.5, dollars for a million tokens.
const PRICE = { fresh: 4, cached: 0.2, written: 5, out: 20 };

export const costOf = (tokens: Record<keyof typeof PRICE, number>) =>
  (tokens.fresh * PRICE.fresh + tokens.cached * PRICE.cached + tokens.written * PRICE.written + tokens.out * PRICE.out) / 1e6;
