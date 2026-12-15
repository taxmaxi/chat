import { config } from "./config.ts";

// Helius says whether a Solana wallet moved after TaxMaxi last read it. What
// a transaction means for the tax is never read here.

type Signature = { signature: string; blockTime: number | null; err: unknown };
export const MOST = 100;

/** The wallet's transactions after that moment, MOST at the most. */
export async function since(address: string, moment: string): Promise<{ at: string; id: string }[]> {
  const res = await fetch(config.helius, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params: [address, { limit: MOST }] }),
    signal: AbortSignal.timeout(15_000),
  });
  // The address holds the key: never let it into an error.
  if (!res.ok) throw new Error(`Helius answered ${res.status}.`);
  const { result, error } = (await res.json()) as { result?: Signature[]; error?: { message: string } };
  if (!result) throw new Error(`Helius: ${error?.message ?? "no answer"}`);
  const from = Date.parse(moment) / 1000;
  return result.filter((s) => !s.err && (s.blockTime ?? 0) > from).map((s) => ({ at: new Date(s.blockTime! * 1000).toISOString(), id: s.signature }));
}
