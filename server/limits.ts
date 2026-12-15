import { config } from "./config.ts";

// Every question costs money, so a day has only so many. Counted in memory:
// a restart starts the day over.

let today = "";
let all = 0;
const asked = new Map<string, number>();

/** Counts a question, or says which limit is reached. */
export function count(visitor: string, demo: boolean): "limit_visitor" | "limit_day" | null {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== today) {
    today = day;
    all = 0;
    asked.clear();
  }
  if (all >= config.perDay) return "limit_day";
  const mine = asked.get(visitor) ?? 0;
  if (demo && mine >= config.perVisitor) return "limit_visitor";
  all++;
  asked.set(visitor, mine + 1);
  return null;
}
