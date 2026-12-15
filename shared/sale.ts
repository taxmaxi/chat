import { amount, day, eur, price } from "./format.ts";
import type { Row, Source } from "./source.ts";

// What selling some of a coin does to the year. The lots, their dates and
// costs, the year so far and the limit are TaxMaxi's; this only walks them
// in the order a sale takes them, first bought first sold, so the slider
// and the agent say the same.

export type SaleLot = {
  units: number;
  /** What all of it cost, in cents. */
  cost: number;
  /** "unsure": an open question may still change its date or cost. */
  state: "free" | "taxed" | "unsure";
  acquired: string;
  /** Its source. */
  ref?: string;
};

export type Sale = {
  id: string;
  symbol: string;
  logo?: string;
  wallet: string;
  /** How many the user asked about. */
  units: number;
  held: number;
  /** The smallest step worth offering. */
  step: number;
  /** Cents for one. */
  price: number;
  lots: SaleLot[];
  year: number;
  soFar: number;
  limit: number;
  refs: { price: string; soFar: string; limit: string };
};

type Cut = { index: number; lot: SaleLot; units: number; proceeds: number; cost: number; gain: number };

export function sell(sale: Sale, units: number) {
  const cuts: Cut[] = [];
  let left = units;
  for (const [index, lot] of sale.lots.entries()) {
    if (left <= 1e-12) break;
    const taken = Math.min(left, lot.units);
    const cost = (lot.cost * taken) / lot.units;
    const proceeds = taken * sale.price;
    cuts.push({ index, lot, units: taken, proceeds, cost, gain: proceeds - cost });
    left -= taken;
  }
  const taxed = cuts.filter((c) => c.lot.state !== "free");
  const gain = taxed.reduce((sum, c) => sum + c.gain, 0);
  const year = sale.soFar + gain;
  const count = (of: Cut[]) => of.reduce((sum, c) => sum + c.units, 0);
  return {
    cuts,
    taxed,
    free: count(cuts.filter((c) => c.lot.state === "free")),
    taxedUnits: count(taxed),
    unsure: count(cuts.filter((c) => c.lot.state === "unsure")),
    proceeds: units * sale.price,
    gain,
    year,
    // The limit is a cliff: at it, all of the year's gains are taxed.
    over: Math.round(year) >= sale.limit,
  };
}

/** The most that can go with the year under the limit; null when no amount does. */
export function most(sale: Sale): number | null {
  let end = sale.held;
  for (const lot of [...sale.lots].reverse()) {
    const start = Math.max(0, end - lot.units);
    if (!sell(sale, end).over) return end;
    const from = sell(sale, start);
    if (!from.over) {
      const each = sale.price - lot.cost / lot.units;
      let units = Math.floor((start + (sale.limit - from.year) / each) / sale.step) * sale.step;
      while (units > start && sell(sale, units).over) units -= sale.step;
      return Number(Math.max(start, units).toFixed(9));
    }
    end = start;
  }
  return null;
}

/** What can go before the first coin that counts for the year. */
export function freeFirst(sale: Sale): number {
  const end = sale.lots.findIndex((l) => l.state !== "free");
  return Number(sale.lots.slice(0, end < 0 ? undefined : end).reduce((sum, l) => sum + l.units, 0).toFixed(9));
}

/** One step in a thousand or finer, always a round number. */
export const stepFor = (held: number) => (held > 0 ? 10 ** (Math.floor(Math.log10(held)) - 3) : 1);

export const yearRef = (sale: Sale, units: number) => `year-${sale.id}-${units}`;
export const gainRef = (sale: Sale, units: number) => `gain-${sale.id}-${units}`;

const parse = /^(year|gain|cut)-([a-z0-9]+)-([\d.]+)(?:-(\d+))?$/;

/** The sources of a sale's own figures, worked out for any amount. */
export function saleSource(sales: Record<string, Sale>, ref: string): Source | undefined {
  const [, kind, id, number, index] = parse.exec(ref) ?? [];
  const sale = sales[id];
  if (!sale) return undefined;
  const units = Number(number);
  const sold = sell(sale, units);
  const coins = (n: number) => `${amount(n)} ${sale.symbol}`;

  const cutSource = (cut: Cut): Source => ({
    title: `${cut.gain < 0 ? "Loss" : "Gain"} on ${coins(cut.units)}`,
    figure: eur(cut.gain),
    say: cut.lot.state === "unsure" ? "An open question may still change when these were bought or what they cost." : undefined,
    rows: [
      { label: "Worth now", note: `${amount(cut.units)} × ${price(sale.price)}`, value: eur(cut.proceeds), logo: "coingecko", to: sale.refs.price },
      { label: "What they cost you", note: day(cut.lot.acquired), value: eur(-cut.cost), logo: sale.logo, to: cut.lot.ref },
    ],
    total: { label: cut.gain < 0 ? "Loss" : "Gain", value: eur(cut.gain) },
  });

  if (kind === "cut") {
    const cut = sold.cuts.find((c) => c.index === Number(index));
    return cut && cutSource(cut);
  }
  const taxed: Row[] = sold.taxed.map((c) => ({
    label: `${coins(c.units)} from ${day(c.lot.acquired)}`,
    note: c.lot.state === "unsure" ? "Has an open question" : undefined,
    value: eur(c.gain),
    logo: sale.logo,
    to: `cut-${sale.id}-${units}-${c.index}`,
  }));
  const free: Row[] = sold.free ? [{ label: `${coins(sold.free)} held over a year`, note: "Tax-free, doesn’t count", value: eur(0), logo: sale.logo, to: sold.cuts[0].lot.ref }] : [];
  if (kind === "gain") {
    if (sold.taxed.length === 1 && !sold.free) return cutSource(sold.taxed[0]);
    return {
      title: `What selling ${coins(units)} adds to ${sale.year}`,
      figure: eur(sold.gain),
      rows: [...free, ...taxed],
      total: { label: "Together", value: eur(sold.gain) },
    };
  }
  return {
    title: units ? `Gains in ${sale.year} if you sell ${coins(units)}` : `Gains in ${sale.year}`,
    figure: eur(sold.year),
    rows: [
      { label: `Sold so far in ${sale.year}`, value: eur(sale.soFar), logo: "taxmaxi", to: sale.refs.soFar },
      ...free,
      ...taxed,
    ],
    total: { label: `Gains in ${sale.year}`, value: eur(sold.year) },
  };
}
