import { createHash, randomBytes } from "node:crypto";
import { config } from "./config.ts";
import { change, read, type Grant } from "./store.ts";

// TaxMaxi's sign-in for apps (OAuth 2.1 with PKCE, read only) and its JSON
// API. Everything about the user's taxes comes from here.

/** The session whose books a visitor sees before connecting their own. */
export const DEMO = "demo";

const secret = () => randomBytes(32).toString("base64url");
const callback = () => `${config.self}/api/connect/callback`;

export class NotConnected extends Error {
  constructor() {
    super("TaxMaxi is not connected any more. Ask the user to connect it again.");
  }
}

async function clientId(): Promise<string> {
  if (config.clientId) return config.clientId;
  const key = `${config.taxmaxi} ${callback()}`;
  const known = read().clients[key];
  if (known) return known;
  const res = await fetch(`${config.taxmaxi}/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Wallet chat", redirect_uris: [callback()], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
  });
  if (!res.ok) throw new Error(`TaxMaxi refused to register this app (${res.status}): ${await res.text()}`);
  const { client_id } = (await res.json()) as { client_id: string };
  change((s) => void (s.clients[key] = client_id));
  return client_id;
}

/** How long a connection lasts: TaxMaxi ends an app's grant after as long. */
export const KEPT = 90 * 86_400_000;

// Sign-ins under way. Anyone may start one, so they are kept in memory and
// only so many: the oldest makes room, and a restart asks to begin again.
type SignIn = { state: string; verifier: string; until: number; demo: boolean };
const signIns = new Map<string, SignIn>();
const MOST_SIGN_INS = 10_000;

/** Starts a sign-in: its id, for the browser to bring back, and where to send the browser. */
export async function connect(demo = false) {
  const client = await clientId();
  const signIn = secret();
  const pending = { state: secret(), verifier: secret(), until: Date.now() + 15 * 60_000, demo };
  if (signIns.size >= MOST_SIGN_INS) signIns.delete(signIns.keys().next().value!);
  signIns.set(signIn, pending);
  const url = new URL(`${config.taxmaxi}/oauth/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: client,
    redirect_uri: callback(),
    scope: "read",
    state: pending.state,
    code_challenge: createHash("sha256").update(pending.verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return { signIn, url: url.toString() };
}

async function token(form: Record<string, string>): Promise<Grant | null> {
  const res = await fetch(`${config.taxmaxi}/oauth/token`, {
    method: "POST",
    body: new URLSearchParams({ client_id: await clientId(), ...form }),
  });
  // Refused for good; anything else is TaxMaxi's trouble, worth another try.
  if (res.status === 400 || res.status === 401) return null;
  if (!res.ok) throw new Error(`TaxMaxi’s sign-in answered ${res.status}.`);
  const got = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
  return { access: got.access_token, refresh: got.refresh_token, expires: Date.now() + got.expires_in * 1000 };
}

/** Ends a sign-in: the session it opened, null when TaxMaxi or the user said no. */
export async function connected(signIn: string, back: URLSearchParams): Promise<string | null> {
  const pending = signIns.get(signIn);
  if (!pending || pending.until < Date.now() || back.get("state") !== pending.state) return null;
  signIns.delete(signIn);
  const iss = back.get("iss");
  const code = back.get("code");
  if (!code || (iss && iss.replace(/\/$/, "") !== config.taxmaxi)) return null;
  const grant = await token({ grant_type: "authorization_code", code, redirect_uri: callback(), code_verifier: pending.verifier });
  if (!grant) return null;
  const session = pending.demo ? DEMO : secret();
  if (pending.demo) await disconnect(DEMO);
  const now = Date.now();
  change((s) => {
    for (const [id, old] of Object.entries(s.sessions)) {
      if (id === DEMO) continue;
      // One from before sessions had an end gets it now.
      if (old.grant) old.until ??= now + KEPT;
      if (!old.grant || old.until! < now) delete s.sessions[id];
    }
    s.sessions[session] = { grant, until: now + KEPT };
  });
  return session;
}

export const isConnected = (session = "") => Boolean(read().sessions[session]?.grant);

export async function disconnect(session: string) {
  const grant = read().sessions[session]?.grant;
  if (!grant) return;
  change((s) => void delete s.sessions[session]);
  try {
    const res = await fetch(`${config.taxmaxi}/oauth/revoke`, {
      method: "POST",
      body: new URLSearchParams({ client_id: await clientId(), token: grant.refresh }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`taxmaxi: revoke answered ${res.status}`);
  } catch (err) {
    console.error("taxmaxi: revoke", err);
  }
}

// A refresh token works once, so calls that need one share it.
const refreshing = new Map<string, Promise<string>>();

async function accessOf(session: string): Promise<string> {
  const grant = read().sessions[session]?.grant;
  if (!grant) throw new NotConnected();
  if (grant.expires > Date.now() + 60_000) return grant.access;
  let next = refreshing.get(session);
  if (!next) {
    next = (async () => {
      const fresh = await token({ grant_type: "refresh_token", refresh_token: grant.refresh });
      change((s) => {
        if (fresh && s.sessions[session]) s.sessions[session].grant = fresh;
        else delete s.sessions[session];
      });
      if (!fresh) throw new NotConnected();
      return fresh.access;
    })().finally(() => refreshing.delete(session));
    refreshing.set(session, next);
  }
  return next;
}

// One question reads the same books several times over.
const FRESH = 30_000;
const kept = new Map<string, { until: number; body: Promise<unknown> }>();

export function get<T>(session: string, path: string): Promise<T> {
  const now = Date.now();
  for (const [key, { until }] of kept) if (until < now) kept.delete(key);
  const key = `${session} ${path}`;
  let hit = kept.get(key);
  if (!hit) {
    const body = (async () => {
      const res = await fetch(`${config.taxmaxi}/api/v1${path}`, {
        headers: { Authorization: `Bearer ${await accessOf(session)}` },
        signal: AbortSignal.timeout(60_000),
      });
      if (res.status === 401) {
        change((s) => void delete s.sessions[session]);
        throw new NotConnected();
      }
      if (!res.ok) {
        const said = (await res.json().catch(() => ({}))) as { reason_said?: string };
        throw new Error(said.reason_said || `TaxMaxi answered ${res.status}.`);
      }
      return res.json();
    })();
    body.catch(() => kept.delete(key));
    hit = { until: now + FRESH, body };
    kept.set(key, hit);
  }
  return hit.body as Promise<T>;
}

// The parts of the API's answers that are read here. Euros are decimal
// strings, "" for none.

export type Wallet = {
  id: string; kind: string; chain: string; address: string; name: string; ens_name: string; suggested_name: string;
  transactions: number; synced_at: string | null;
};
export type Lot = {
  id: string; transaction: string; wallet: string; kind: "bought" | "reward" | "received"; units: string; acquired: string; cost_eur: string;
  state: "taxable" | "tax_free" | "unknown"; tax_free_on: string; tax_free_at_the_latest: boolean; reason: string;
  value_eur: string; gain_eur: string;
};
export type Coin = {
  asset: string; coin: string; chain: string; symbol: string; name: string; image: string; spam: boolean; scam?: boolean;
  units: string; price_state: string; price_eur: string; value_eur: string; cost_eur: string; lots: Lot[];
};
export type Holdings = { day: string; coins: Coin[]; year_so_far_eur: string; limit_eur: string };
export type Movement = { direction: "in" | "out"; role: string; amount: string; asset: string; symbol: string; counterparty: string; counterparty_name: string };
export type Leg = {
  kind: string; asset: string; symbol: string; amount: string; treatment: string; result_eur: string; provisional: boolean;
  value_eur: string; price_eur: string; price_source: string; price_coin: string; priced_at: string | null; cause_said: string;
  assumed_keys: { key: string }[] | null;
};
export type Transaction = {
  id: string; wallet: string; chain: string; time: string; kind: string; program: string; protocol: string; failed: boolean;
  movements: Movement[]; legs: Leg[]; value_eur: string; question: { state: string } | null;
};
export type Transactions = { transactions: Transaction[]; total: number; next: string };
export type Year = {
  year: number; running: boolean; ready: boolean; taxable_eur: string; low_eur: string; high_eur: string; unread_lines: number; low_unknown_lines: number; lines: number;
  figures_withheld: string;
  figures: null | {
    taxable_eur: string;
    private_sales: { net_eur: string; gains_eur: string; losses_eur: string; tax_free_eur: string; limit_eur: string; under_limit: boolean };
    other_income: { income_eur: string; limit_eur: string; under_limit: boolean };
    capital_income: unknown;
  };
};
export type Question = {
  id: string; wallet: string; kind: string; direction: string; counterparty: string; counterparty_name: string; transactions: string[];
  value_eur: string; asked: boolean; asked_in: string; holds: number[] | null; rows: Transaction[] | null;
  share: { year: number; low_eur: string; high_eur: string }[] | null;
};

export const wallets = (s: string) => get<{ wallets: Wallet[] }>(s, "/wallets").then((r) => r.wallets);
export const holdings = (s: string) => get<Holdings>(s, "/holdings");
export const years = (s: string) => get<{ years: Year[] }>(s, "/reports").then((r) => r.years);
export const questions = (s: string) => get<{ questions: Question[] }>(s, "/questions").then((r) => r.questions);
export const transactions = (s: string, query: Record<string, string>) => get<Transactions>(s, `/transactions?${new URLSearchParams(query)}`);

/** Every transaction of a year, page by page. */
export async function yearOf(s: string, year: number): Promise<Transaction[]> {
  const all: Transaction[] = [];
  let after = "";
  do {
    const page = await transactions(s, { date: String(year), limit: "500", ...(after && { after }) });
    all.push(...page.transactions);
    after = page.next;
  } while (after);
  return all;
}
