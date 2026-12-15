import { config } from "./config.ts";

// Coingecko says what a coin is worth now and what it did before. A coin is
// found by its contract, never by its symbol alone when the user holds it,
// as any token can call itself JUP.

const platforms: Record<string, string> = {
  solana: "solana",
  ethereum: "ethereum",
  base: "base",
  arbitrum: "arbitrum-one",
  optimism: "optimistic-ethereum",
  polygon: "polygon-pos",
  bnb: "binance-smart-chain",
};

/** The same chains, as the on-chain data names them. */
const networks: Record<string, string> = {
  solana: "solana",
  ethereum: "eth",
  base: "base",
  arbitrum: "arbitrum",
  optimism: "optimism",
  polygon: "polygon_pos",
  bnb: "bsc",
};

const kept = new Map<string, { until: number; body: Promise<unknown> }>();

async function ask<T>(path: string, seconds: number): Promise<T> {
  const now = Date.now();
  for (const [key, { until }] of kept) if (until < now) kept.delete(key);
  let hit = kept.get(path);
  if (!hit) {
    const body = fetch(`https://pro-api.coingecko.com/api/v3${path}`, {
      headers: { "x-cg-pro-api-key": config.coingecko },
      signal: AbortSignal.timeout(15_000),
    }).then((res) => {
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Coingecko answered ${res.status}.`);
      return res.json();
    });
    body.catch(() => kept.delete(path));
    hit = { until: now + seconds * 1000, body };
    kept.set(path, hit);
  }
  return hit.body as Promise<T>;
}

export type Market = {
  id: string;
  symbol: string;
  name: string;
  image: string;
  /** Cents. */
  price: number;
  /** In percent, null where Coingecko has none. */
  change: { day: number | null; week: number | null; month: number | null; year: number | null };
  rank: number | null;
  at: string;
};

type Detail = {
  id: string;
  symbol: string;
  name: string;
  image: { small: string };
  market_cap_rank: number | null;
  last_updated: string;
  market_data: Record<string, { eur?: number } | undefined> & { current_price: { eur?: number } };
};

const brief = "localization=false&tickers=false&community_data=false&developer_data=false";

function marketOf(d: Detail | null): Market | null {
  const eur = d?.market_data.current_price.eur;
  if (!d || !eur) return null;
  const change = (over: string) => d.market_data[`price_change_percentage_${over}_in_currency`]?.eur ?? null;
  return {
    id: d.id,
    symbol: d.symbol.toUpperCase(),
    name: d.name,
    image: d.image.small,
    price: eur * 100,
    change: { day: change("24h"), week: change("7d"), month: change("30d"), year: change("1y") },
    rank: d.market_cap_rank,
    at: d.last_updated,
  };
}

/** A coin the user holds: by its Coingecko id when known, else its contract. */
export async function marketOfHeld(coin: { coin: string; asset: string; chain: string }): Promise<Market | null> {
  if (coin.coin) return marketOf(await ask(`/coins/${encodeURIComponent(coin.coin)}?${brief}`, 60));
  const platform = platforms[coin.chain];
  const contract = coin.asset.split(":").at(-1)!;
  if (!platform || contract === "native") return null;
  return marketOf(await ask(`/coins/${platform}/contract/${encodeURIComponent(contract)}?${brief}`, 60));
}

/** Any other coin: the best ranked one of that symbol or name. */
export async function marketNamed(name: string): Promise<Market | null> {
  const { coins } = await ask<{ coins: { id: string; symbol: string; name: string }[] }>(`/search?query=${encodeURIComponent(name)}`, 3600);
  const is = (s: string) => s.toLowerCase() === name.toLowerCase();
  const best = coins.find((c) => is(c.symbol) || is(c.name) || is(c.id)) ?? coins[0];
  return best ? marketOf(await ask(`/coins/${encodeURIComponent(best.id)}?${brief}`, 60)) : null;
}

/** A year of daily prices, the oldest first. */
export async function yearOfPrices(id: string): Promise<[number, number][]> {
  const got = await ask<{ prices: [number, number][] } | null>(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=eur&days=365&interval=daily`, 600);
  return (got?.prices ?? []).map(([at, eur]) => [at, eur * 100]);
}

const PICTURES = "https://coin-images.coingecko.com/";
const aPicture = /^coins\/images\/\d+\/small\/[\w.%-]+$/;

/** Pictures of tokens by their contract, as paths this app hands on (picture below). */
export async function picturesOf(chain: string, contracts: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const network = networks[chain];
  if (!network) return found;
  for (let i = 0; i < contracts.length; i += 30) {
    const some = contracts.slice(i, i + 30).map(encodeURIComponent).join(",");
    const got = await ask<{ data: { attributes: { address: string; image_url: string | null } }[] } | null>(`/onchain/networks/${network}/tokens/multi/${some}`, 86_400);
    for (const { attributes: token } of got?.data ?? []) {
      const path = (token.image_url ?? "").split("?")[0].replace(PICTURES, "").replace("/large/", "/small/");
      if (aPicture.test(path)) found.set(token.address.toLowerCase(), `/api/picture/${path}`);
    }
  }
  return found;
}

/** A coin's picture itself, so that a visitor's browser asks only this app. */
export const picture = (path: string) => (aPicture.test(path) ? fetch(PICTURES + path, { signal: AbortSignal.timeout(10_000) }) : null);

type PoolList = { data: { attributes: { address: string; name: string; token_price_usd: string | null; reserve_in_usd: string | null } }[] } | null;

export type Pools = {
  /** Cents for one, in the deepest pool. */
  price: number;
  /** Cents in all of them together. */
  liquidity: number;
  deepest: { name: string; liquidity: number; href: string }[];
};

/** The pools a token trades in on chain, the deepest first; null for a chain's own coin, or with no pool. */
export async function poolsOfHeld(coin: { asset: string; chain: string }): Promise<Pools | null> {
  const network = networks[coin.chain];
  const contract = coin.asset.split(":").at(-1)!;
  if (!network || contract === "native") return null;
  const [found, dollar] = await Promise.all([
    ask<PoolList>(`/onchain/networks/${network}/tokens/${encodeURIComponent(contract)}/pools?page=1`, 60),
    ask<{ "usd-coin"?: { eur?: number } }>("/simple/price?ids=usd-coin&vs_currencies=eur", 600),
  ]);
  const eur = dollar["usd-coin"]?.eur;
  if (!found || !eur) return null;
  const pools = found.data
    .map(({ attributes: p }) => ({
      name: p.name,
      price: Number(p.token_price_usd ?? 0) * eur * 100,
      liquidity: Number(p.reserve_in_usd ?? 0) * eur * 100,
      href: `https://www.geckoterminal.com/${network}/pools/${encodeURIComponent(p.address)}`,
    }))
    .filter((p) => p.liquidity > 0 && p.price > 0)
    .sort((a, b) => b.liquidity - a.liquidity);
  if (!pools.length) return null;
  return { price: pools[0].price, liquidity: pools.reduce((sum, p) => sum + p.liquidity, 0), deepest: pools.slice(0, 5) };
}

export const pageOf = (id: string) => `https://www.coingecko.com/en/coins/${id}`;
