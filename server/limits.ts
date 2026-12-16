import { isIPv6 } from "node:net";
import { config } from "./config.ts";
import { change, read } from "./store.ts";

// Every question costs money, so a day has only so many, and only so many
// dollars. The questions are counted in memory, where a restart starts the
// day over; the dollars are kept in the store, where it doesn't.

let today = "";
let all = 0;
const asked = new Map<string, number>();
const now = () => new Date().toISOString().slice(0, 10);

/** Who an address is counted as: itself, or for IPv6 its /64, which one machine usually holds whole. */
export function networkOf(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (!isIPv6(address) || address.includes("%")) return address;
  // The URL writes an address one way only, with at most one gap.
  const [head, tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const gap = tail === undefined ? 0 : 8 - front.length - back.length;
  return `${[...front, ...Array<string>(gap).fill("0"), ...back].slice(0, 4).join(":")}::/64`;
}

/** Counts a question that may cost so many dollars, or says which limit is reached. */
export function count(visitor: string, demo: boolean, dollars = 0): "limit_visitor" | "limit_day" | null {
  const day = now();
  if (day !== today) {
    today = day;
    all = 0;
    asked.clear();
  }
  const gone = spent() + held;
  if (all >= config.perDay || gone >= config.dollarsPerDay || gone + dollars > config.dollarsPerDay) return "limit_day";
  const who = `${demo ? "demo" : "own"} ${visitor}`;
  const mine = asked.get(who) ?? 0;
  if (mine >= (demo ? config.perVisitor : config.perConnected)) return "limit_visitor";
  all++;
  asked.set(who, mine + 1);
  return null;
}

/** Sign-ins one visitor may start in an hour. */
const SIGN_INS = 20;
let hour = 0;
const started = new Map<string, number>();

/** Counts a sign-in started, false when the visitor's are used up. */
export function maySignIn(visitor: string): boolean {
  const at = Math.floor(Date.now() / 3_600_000);
  if (at !== hour) {
    hour = at;
    started.clear();
  }
  const mine = started.get(visitor) ?? 0;
  if (mine >= SIGN_INS) return false;
  started.set(visitor, mine + 1);
  return true;
}

// What the answers being written may still cost. Without it, questions sent
// at once would all pass before the first of them is booked.
let held = 0;

/** Sets dollars aside for an answer; call what it returns when the answer ends. */
export function hold(dollars: number): () => void {
  let done = false;
  held += dollars;
  const release = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    held -= dollars;
  };
  // No answer takes this long: one whose end was never heard of holds nothing.
  const timer = setTimeout(release, 10 * 60_000).unref();
  return release;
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
