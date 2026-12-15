import { createHash } from "node:crypto";
import { amount, day, eur, price, short } from "../shared/format.ts";
import type { Books, WalletCard } from "../shared/messages.ts";
import type { Event, Row, Source, Sources } from "../shared/source.ts";
import * as gecko from "./coingecko.ts";
import { config } from "./config.ts";
import * as tm from "./taxmaxi.ts";

// Turns TaxMaxi's answers into sources: what a figure is made of, and what
// opens one step deeper. A figure is handed to the model as a finished link
// to its source, so it copies figures and never makes one.

/** Cents of a decimal string of euros. */
export const cents = (euros: string) => Number(euros || 0) * 100;

/** A name off the chain is anyone's text: keep it short and free of markup. */
export const clean = (name: string) => name.replace(/[^\p{L}\p{N} .$+&'’-]/gu, "").trim().slice(0, 24) || "a coin with no name";

const explorers: Record<string, [string, string]> = {
  solana: ["Solscan", "https://solscan.io/tx/"],
  ethereum: ["Etherscan", "https://etherscan.io/tx/"],
  base: ["BaseScan", "https://basescan.org/tx/"],
  arbitrum: ["Arbiscan", "https://arbiscan.io/tx/"],
  optimism: ["Optimism’s explorer", "https://optimistic.etherscan.io/tx/"],
  polygon: ["PolygonScan", "https://polygonscan.com/tx/"],
  bnb: ["BscScan", "https://bscscan.com/tx/"],
};

const cards: Record<string, { logo: string; colours: string[] }> = {
  solana: { logo: "solana", colours: ["#5b3fd1", "#17594a", "#7a3f9c"] },
  ethereum: { logo: "ethereum", colours: ["#3c4a8f"] },
  base: { logo: "base", colours: ["#1546c9"] },
  arbitrum: { logo: "arbitrum", colours: ["#213b5c"] },
  optimism: { logo: "optimism", colours: ["#a3222b"] },
  polygon: { logo: "polygon", colours: ["#5a2fb0"] },
  bnb: { logo: "bnb", colours: ["#6d5410"] },
  bitcoin: { logo: "bitcoin", colours: ["#9a5410"] },
  coinbase: { logo: "coinbase", colours: ["#0b4fe0"] },
  kraken: { logo: "kraken-disc", colours: ["#5237c4"] },
};
const plain = { logo: "taxmaxi", colours: ["#2f4a41"] };
export const logoOf = (chain: string) => (cards[chain] ?? plain).logo;

export const nameOf = (w?: tm.Wallet) =>
  !w ? "a wallet" : clean(w.name || w.ens_name || "") !== clean("") ? clean(w.name || w.ens_name) : w.address ? short(w.address) : w.chain.replace(/^./, (c) => c.toUpperCase());

/** The sources one tool call found. */
export class Finds {
  sources: Sources = {};

  put(source: Source): string {
    const ref = `r${createHash("sha256").update(JSON.stringify(source)).digest("hex").slice(0, 9)}`;
    this.sources[ref] = source;
    return ref;
  }

  /** A figure as the model hands it on. */
  link(text: string, to: Source | string): string {
    return `[${text}](#${typeof to === "string" ? to : this.put(to)})`;
  }
}

// A row about a coin shows the coin: TaxMaxi's picture of it, Coingecko's
// for one no longer held, else its first letter. A wallet shows its chain.

const letter = (symbol: string) => `letter:${clean(symbol).replace(/[^\p{L}\p{N}]/gu, "").slice(0, 1).toUpperCase() || "?"}`;

export const picture = (coin: tm.Coin) => (coin.image ? `${config.taxmaxi}${coin.image}` : (pictures.get(keyOf(coin.chain, coin.asset)) ?? letter(coin.symbol)));

/** Coins' pictures, "" for one nobody has; the same for every user. */
const pictures = new Map<string, string>();
const contractOf = (asset: string) => asset.split(":").at(-1)!.toLowerCase();
const keyOf = (chain: string, asset: string) => `${chain} ${contractOf(asset)}`;
const pictureOf = (chain: string, asset: string, symbol: string) => pictures.get(keyOf(chain, asset)) || letter(symbol);

/** Finds the pictures of the coins in these transactions. Without one, a row still has its letter. */
export async function learnPictures(session: string, all: tm.Transaction[]) {
  const { coins } = await tm.holdings(session);
  for (const c of coins) if (c.image) pictures.set(keyOf(c.chain, c.asset), `${config.taxmaxi}${c.image}`);
  const missing = new Map<string, Set<string>>();
  for (const t of all)
    for (const { asset } of [...t.legs.filter((l) => l.price_source !== "spam"), ...t.movements.filter((m) => m.role !== "fee")]) {
      if (!asset || pictures.has(keyOf(t.chain, asset))) continue;
      if (contractOf(asset) === "native") pictures.set(keyOf(t.chain, asset), /^(base|arbitrum|optimism)$/.test(t.chain) ? "ethereum" : logoOf(t.chain));
      else missing.set(t.chain, (missing.get(t.chain) ?? new Set()).add(asset.split(":").at(-1)!));
    }
  await Promise.all(
    [...missing].map(async ([chain, contracts]) => {
      const asked = [...contracts].slice(0, 150);
      const found = await gecko.picturesOf(chain, asked);
      for (const c of asked) pictures.set(keyOf(chain, c), found.get(c.toLowerCase()) ?? "");
    }),
  ).catch((err) => console.error("pictures:", err));
}

const reasons: Record<string, string> = {
  origin_unknown: "TaxMaxi doesn’t know yet where these came from, so it counts from the day they arrived.",
  own_wallet_not_read: "They came from a wallet of yours TaxMaxi doesn’t read yet, so it counts from the day they arrived.",
  purchase_date_missing: "The day you bought them is missing, so TaxMaxi counts from the day they arrived.",
  gift_date_missing: "The day the giver bought them is missing, so TaxMaxi counts from the day they arrived.",
  date_not_known: "You said you don’t know the day, so TaxMaxi counts from the day they arrived.",
  under_review: "TaxMaxi still has a question about these, and your answer may change their date or cost.",
  more_sent_than_held: "This wallet sent more than its history shows it had.",
};
export const reasonOf = (lot: tm.Lot) => reasons[lot.reason];

const came = { bought: "Bought", reward: "Earned", received: "Arrived" };

export function lotSource(coin: tm.Coin, lot: tm.Lot, wallets: tm.Wallet[]): Source {
  const symbol = clean(coin.symbol);
  const wallet = wallets.find((w) => w.id === lot.wallet);
  const explorer = explorers[wallet?.chain ?? coin.chain];
  const events: Event[] = [{ day: day(lot.acquired), what: `${came[lot.kind] ?? "Arrived"}, at a cost of ${eur(cents(lot.cost_eur))}`, logo: logoOf(wallet?.chain ?? coin.chain) }];
  if (lot.tax_free_on) {
    const free = lot.state === "tax_free";
    events.push({ day: day(lot.tax_free_on), what: `Tax-free from here on${lot.tax_free_at_the_latest ? ", at the latest" : ""}`, mark: free ? "free" : "wait" });
  }
  return {
    title: `${amount(Number(lot.units))} ${symbol} in ${nameOf(wallet)}`,
    figure: lot.state === "tax_free" ? "Tax-free" : lot.tax_free_on ? `Tax-free on ${day(lot.tax_free_on)}` : "Waits on your answer",
    say: reasonOf(lot),
    events,
    link: explorer && lot.transaction ? { label: `On ${explorer[0]}`, href: explorer[1] + encodeURIComponent(lot.transaction) } : undefined,
  };
}

/** A coin's lots, the one a sale takes first on top. */
export function coinSource(finds: Finds, coin: tm.Coin, wallets: tm.Wallet[], lots = coin.lots, title = `Your ${clean(coin.symbol)}`): Source {
  const units = lots.reduce((sum, l) => sum + Number(l.units), 0);
  return {
    title,
    figure: `${amount(units)} ${clean(coin.symbol)}`,
    rows: lots.map((lot) => ({
      label: `${amount(Number(lot.units))} ${clean(coin.symbol)} from ${day(lot.acquired)}`,
      note: lot.state === "tax_free" ? "Tax-free" : lot.tax_free_on ? `Tax-free on ${day(lot.tax_free_on)}` : "Waits on your answer",
      value: lot.value_eur ? eur(cents(lot.value_eur)) : "",
      logo: picture(coin),
      to: finds.put(lotSource(coin, lot, wallets)),
    })),
  };
}

const verbs: Record<string, string> = { staking: "Staking", liquidity: "Liquidity", lending: "Lending", mint: "Mint", none: "Other" };

export function whatHappened(t: tm.Transaction): string {
  const side = (direction: "in" | "out") => {
    const of = t.movements.filter((m) => m.direction === direction && m.role !== "fee");
    const named = of.slice(0, 2).map((m) => `${amount(Number(m.amount))} ${clean(m.symbol)}`);
    return { of, said: named.join(" and ") + (of.length > 2 ? ` and ${of.length - 2} more` : "") };
  };
  const [into, out] = [side("in"), side("out")];
  const with_ = (m?: tm.Movement) => (m?.counterparty_name ? clean(m.counterparty_name) : m?.counterparty ? short(m.counterparty) : "");
  if (into.said && out.said) return t.kind === "swap" || t.kind === "sent" ? `Swapped ${out.said} for ${into.said}` : `${verbs[t.kind] ?? "Exchanged"}: ${out.said} out, ${into.said} in`;
  if (verbs[t.kind] && t.kind !== "none") return `${verbs[t.kind]}: ${out.said ? `${out.said} out` : into.said ? `${into.said} in` : "nothing moved"}`;
  if (out.said) return `Sent ${out.said}${with_(out.of[0]) && ` to ${with_(out.of[0])}`}`;
  if (into.said) return `Received ${into.said}${with_(into.of[0]) && ` from ${with_(into.of[0])}`}`;
  return t.failed ? "A failed transaction" : "A transaction that moved nothing";
}

/** The coin a transaction is named after first: what went out, else what came in. */
export function mainPicture(t: tm.Transaction): string {
  const moved = t.movements.filter((m) => m.role !== "fee");
  const m = moved.find((m) => m.direction === "out") ?? moved[0];
  return m ? pictureOf(t.chain, m.asset, m.symbol) : logoOf(t.chain);
}

export const treatments: Record<string, string> = {
  taxable: "Counts for tax",
  partly_taxable: "Partly tax-free",
  tax_free: "Tax-free",
  income: "Income",
  capital_income: "Capital income",
  cost: "Bought, its year starts",
  fee: "Network fee",
  moved: "Moved between your wallets",
  locked: "Deposited, no sale",
  returned: "Came back, no purchase",
  none: "Not taxed",
};

const pricedBy: Record<string, string> = {
  coingecko_market: "Coingecko’s price at that moment",
  coingecko_daily: "Coingecko’s price of that day",
  dex_candle: "Coingecko’s on-chain price of that minute",
  stablecoin: "One dollar at the central bank’s rate",
  swap: "Worth what it was swapped for",
  paid: "Worth what you paid",
  exchange: "The exchange’s own value",
  entered: "The price you entered",
};

const isSale = (leg: tm.Leg) => leg.kind === "disposal" && /^(partly_)?taxable$/.test(leg.treatment);

/** The gain may be too high: what some of the coins cost is not known. */
export const costUnknown = (leg: tm.Leg) => leg.kind === "disposal" && (leg.assumed_keys ?? []).some((a) => a.key === "origin_unknown");

export function txSource(t: tm.Transaction, wallets: tm.Wallet[]): Source {
  const wallet = wallets.find((w) => w.id === t.wallet);
  const sales = t.legs.filter((l) => l.kind === "disposal" && l.result_eur && l.value_eur);
  const explorer = explorers[t.chain];
  const link = explorer ? { label: `On ${explorer[0]}`, href: explorer[1] + encodeURIComponent(t.id) } : undefined;
  const open = t.question?.state === "open" || t.question?.state === "waiting" || t.legs.some((l) => l.provisional);
  const say = t.legs.some(costUnknown)
    ? "TaxMaxi doesn’t know yet where some of these coins came from, so what you really paid may be missing here."
    : open ? "TaxMaxi still has a question about this one, so the figure may change with your answer." : undefined;
  const coin = (l: tm.Leg) => pictureOf(t.chain, l.asset, l.symbol);
  const when = `${day(t.time)}, in ${nameOf(wallet)}`;
  if (sales.length === 1 && sales[0].treatment !== "partly_taxable") {
    const [sale] = sales;
    const gain = cents(sale.result_eur);
    const free = sale.treatment === "tax_free";
    return {
      title: whatHappened(t),
      figure: eur(gain),
      say,
      rows: [
        { label: `${amount(Number(sale.amount))} ${clean(sale.symbol)} were worth`, note: pricedBy[sale.price_source], value: eur(cents(sale.value_eur)), logo: coin(sale) },
        { label: "What they cost you", note: when, value: eur(gain - cents(sale.value_eur)), logo: coin(sale) },
      ],
      total: { label: `${free ? "Tax-free " : ""}${gain < 0 ? "loss" : "gain"}`.replace(/^./, (c) => c.toUpperCase()), value: eur(gain) },
      link,
    };
  }
  const counted = t.legs.filter((l) => isSale(l) || l.treatment === "income");
  return {
    title: whatHappened(t),
    figure: counted.length ? eur(counted.reduce((sum, l) => sum + cents(l.result_eur), 0)) : t.value_eur ? eur(cents(t.value_eur)) : "No price",
    say,
    rows: t.legs
      .filter((l) => l.kind !== "fee")
      .slice(0, 20)
      .map((l) => ({ label: `${amount(Number(l.amount))} ${clean(l.symbol)}`, note: treatments[l.treatment] ?? "Not read yet", value: l.result_eur && l.treatment !== "cost" ? eur(cents(l.result_eur)) : l.value_eur ? eur(cents(l.value_eur)) : "", logo: coin(l) })),
    link,
    events: [{ day: day(t.time), what: `In ${nameOf(wallet)}`, logo: logoOf(t.chain) }],
  };
}

type Part = { t: tm.Transaction; leg: tm.Leg; cents: number };

/** A year's sales or income, the biggest first; what is left in one row. */
function listed(finds: Finds, title: string, total: number, parts: Part[], wallets: tm.Wallet[]): Source {
  const SHOWN = 25;
  const big = parts.filter((p) => Math.round(p.cents)).sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents)).slice(0, SHOWN);
  const rest = total - big.reduce((sum, p) => sum + Math.round(p.cents), 0);
  const rows: Row[] = big.map((p) => ({
    label: `${amount(Number(p.leg.amount))} ${clean(p.leg.symbol)}`,
    note: `${day(p.t.time, false)}${p.leg.provisional ? ", has an open question" : ""}`,
    value: eur(p.cents),
    logo: pictureOf(p.t.chain, p.leg.asset, p.leg.symbol),
    to: finds.put(txSource(p.t, wallets)),
  }));
  if (Math.round(rest)) rows.push({ label: parts.length > big.length ? "Smaller ones" : "Rounding and fees", value: eur(rest), logo: "taxmaxi" });
  return { title, figure: eur(total), rows, total: { label: "Together", value: eur(total) } };
}

export async function yearSources(finds: Finds, session: string, year: number, net: number | null, income: number | null = null) {
  const [all, wallets] = await Promise.all([tm.yearOf(session, year), tm.wallets(session)]);
  await learnPictures(session, all);
  const parts = (of: (leg: tm.Leg) => boolean): Part[] => all.flatMap((t) => t.legs.filter(of).map((leg) => ({ t, leg, cents: cents(leg.result_eur) })));
  const sales = parts(isSale);
  return {
    sales,
    wallets,
    // Null is a total TaxMaxi keeps back: then there is nothing to list them against.
    net: net === null ? "" : finds.put(listed(finds, `Gains in ${year}`, net, sales, wallets)),
    income: income === null ? "" : finds.put(listed(finds, `Staking and other income in ${year}`, income, parts((l) => l.treatment === "income"), wallets)),
  };
}

export const limitSource = (limit: number): Source => ({
  title: "The limit for private sales",
  figure: eur(limit),
  say: "Stay under it and the year’s gains are tax-free. Reach it and all of them are taxable, not just the part above.",
  link: { label: "§ 23 (3) EStG", href: "https://www.gesetze-im-internet.de/estg/__23.html" },
});

export const incomeLimitSource = (limit: number): Source => ({
  title: "The limit for staking and other income",
  figure: eur(limit),
  say: "Stay under it and the year’s income is tax-free. Reach it and all of it is taxable.",
  link: { label: "§ 22 Nr. 3 EStG", href: "https://www.gesetze-im-internet.de/estg/__22.html" },
});

export const swapSource: Source = {
  title: "For tax, a swap is",
  figure: "A sale",
  say: "The tax office treats swapping one coin for another as selling the first and buying the second.",
  link: { label: "The ministry’s letter, Rn. 54", href: "https://www.taxmaxi.com/de/tax/bmf-schreiben#rn-54" },
};

export const worth = (coin: tm.Coin) => cents(coin.value_eur);
export const real = (coins: tm.Coin[]) => coins.filter((c) => !c.spam && !c.scam);

/** A year's limit is gone with the year: in December that is the question. */
const december = () => new Date().toLocaleDateString("en-GB", { month: "numeric", timeZone: "Europe/Berlin" }) === "12";

/** Over the limit the question is how to get back under it, else how much room is left. */
function limitQuestion(soFar: number, limit: number) {
  const named = `Germany’s ${eur(limit).replace(".00", "")} limit`;
  return Math.round(soFar) >= limit ? `Can I still get under ${named}${december() ? " before New Year" : ""}?` : `How close am I to ${named}?`;
}

/** The sidebar's cards, and questions worth asking of these books. */
export async function booksOf(session: string): Promise<Books> {
  const [wallets, held, years] = await Promise.all([tm.wallets(session), tm.holdings(session), tm.years(session)]);
  const finds = new Finds();
  const seen: Record<string, number> = {};
  const coins = real(held.coins);
  const list: WalletCard[] = wallets.map((wallet) => {
    const mine = coins
      .map((coin) => ({ coin, lots: coin.lots.filter((l) => l.wallet === wallet.id) }))
      .filter((c) => c.lots.length)
      .map((c) => ({ ...c, value: c.lots.reduce((sum, l) => sum + cents(l.value_eur), 0) }))
      .sort((a, b) => b.value - a.value);
    const value = mine.reduce((sum, c) => sum + c.value, 0);
    const look = cards[wallet.chain] ?? plain;
    const nth = (seen[wallet.chain] = (seen[wallet.chain] ?? -1) + 1);
    const ref = finds.put({
      title: nameOf(wallet),
      figure: eur(value),
      say: mine.length ? undefined : "TaxMaxi found no coins here.",
      rows: mine.map((c) => ({
        label: `${amount(c.lots.reduce((sum, l) => sum + Number(l.units), 0))} ${clean(c.coin.symbol)}`,
        note: c.coin.price_eur ? `${price(cents(c.coin.price_eur))} each` : "No price",
        value: c.coin.price_eur ? eur(c.value) : "",
        logo: picture(c.coin),
        to: finds.put(coinSource(finds, c.coin, wallets, c.lots, `${clean(c.coin.symbol)} in ${nameOf(wallet)}`)),
      })),
    });
    return { ref, name: nameOf(wallet), logo: look.logo, colour: look.colours[nth % look.colours.length], value };
  });
  const top = coins.filter((c) => !/usd|eur/i.test(c.symbol)).sort((a, b) => worth(b) - worth(a))[0];
  const running = years.find((y) => y.running);
  const open = years.find((y) => y.lines > 0);
  return {
    wallets: list,
    sources: finds.sources,
    starters: [
      ...(held.limit_eur && cents(held.year_so_far_eur) > 0 ? [limitQuestion(cents(held.year_so_far_eur), cents(held.limit_eur))] : []),
      ...(top ? [`How much ${clean(top.symbol)} can I sell ${december() ? "before New Year " : ""}without paying tax?`] : []),
      ...(running ? [`What made up my gains in ${running.year}?`] : []),
      ...(open ? [`What’s still open for ${open.year}?`] : []),
    ],
  };
}
