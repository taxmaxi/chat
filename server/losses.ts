import { amount, day, eur, price } from "../shared/format.ts";
import type { Found } from "../shared/messages.ts";
import type { Row } from "../shared/source.ts";
import * as b from "./books.ts";
import * as gecko from "./coingecko.ts";
import * as tm from "./taxmaxi.ts";

// Whether a year over the limit can still end under it: the limit is a
// cliff, so a loss taken before New Year can make all of its gains tax-free.
// Dates, costs and the year so far are TaxMaxi's, the prices Coingecko's.

const { cents, clean, nameOf } = b;

/** Coins asked a price of, the ones with most to lose first. */
const MOST = 12;

type Spot = { coin: tm.Coin; wallet?: tm.Wallet; lots: tm.Lot[] };
export type Loss = { units: number; loss: number; lots: { lot: tm.Lot; gain: number }[] };

/** The sale from one wallet that loses the most: first bought goes first, so a loss may lie behind a gain. */
export function biggestLoss(lots: tm.Lot[], each: number): Loss | null {
  let best: Loss | null = null;
  let units = 0;
  let sum = 0;
  const gone: Loss["lots"] = [];
  for (const lot of lots) {
    const gain = lot.state === "tax_free" ? 0 : Number(lot.units) * each - cents(lot.cost_eur);
    units += Number(lot.units);
    sum += gain;
    gone.push({ lot, gain });
    if (sum < (best?.loss ?? 0)) best = { units: Number(units.toFixed(9)), loss: sum, lots: [...gone] };
  }
  return best;
}

export async function getUnderLimit(session: string): Promise<Found> {
  const finds = new b.Finds();
  const [held, wallets, years] = await Promise.all([tm.holdings(session), tm.wallets(session), tm.years(session)]);
  const year = Number(held.day.slice(0, 4));
  const soFar = cents(held.year_so_far_eur);
  const limit = cents(held.limit_eur);
  const report = years.find((y) => y.year === year);
  const { net } = await b.yearSources(finds, session, year, soFar);
  const limitRef = finds.put(b.limitSource(limit));
  const known = { today: day(held.day), last_day_that_counts: day(`${year}-12-31`), gains_of_the_year_so_far: finds.link(eur(soFar), net), limit: finds.link(eur(limit), limitRef) };
  if (Math.round(soFar) < limit) return { found: "Under it already", data: { ...known, gains_that_still_fit: `less than ${eur(limit - Math.max(soFar, 0))}`, open_questions_for_the_year: report?.lines ?? 0, note: "The year is under the limit already, so its gains are tax-free as it stands. Reach the limit and all of them are taxable. Coins held over a year don't count toward it." }, sources: finds.sources };

  const spots: (Spot & { guess: number })[] = b
    .real(held.coins)
    .flatMap((coin) => [...new Set(coin.lots.map((l) => l.wallet))].map((id) => ({ coin, wallet: wallets.find((w) => w.id === id), lots: coin.lots.filter((l) => l.wallet === id && Number(l.units) > 0) })))
    .map((s) => ({ ...s, guess: s.coin.price_eur ? (biggestLoss(s.lots, cents(s.coin.price_eur))?.loss ?? 0) : 0 }))
    .filter((s) => s.guess <= -100)
    .sort((x, y) => x.guess - y.guess);
  const asked = spots.slice(0, MOST);
  const priced = await Promise.all(asked.map(async (s) => ({ ...s, market: await gecko.marketOfHeld(s.coin) })));
  const sales = priced
    .flatMap((s) => {
      const loss = s.market && biggestLoss(s.lots, s.market.price);
      return s.market && loss ? [{ ...s, market: s.market, loss }] : [];
    })
    .sort((x, y) => x.loss.loss - y.loss.loss);

  // The fewest sales that do it; all of them when even that is not enough.
  const taken: typeof sales = [];
  let after = soFar;
  for (const sale of sales) {
    if (Math.round(after) < limit) break;
    taken.push(sale);
    after += sale.loss.loss;
  }
  const under = Math.round(after) < limit;

  const rows: (Row & { to: string })[] = taken.map((s) => {
    const symbol = clean(s.coin.symbol);
    return {
      label: `${amount(s.loss.units)} ${symbol}`,
      note: `In ${nameOf(s.wallet)}, ${price(s.market.price)} each`,
      value: eur(s.loss.loss),
      logo: b.picture(s.coin),
      to: finds.put({
        title: `Loss on ${amount(s.loss.units)} ${symbol}`,
        figure: eur(s.loss.loss),
        rows: s.loss.lots
          .filter(({ lot, gain }) => Math.round(gain) || lot.state !== "taxable")
          .map(({ lot, gain }) => ({
            label: `${amount(Number(lot.units))} ${symbol} from ${day(lot.acquired)}`,
            note: lot.state === "tax_free" ? "Held over a year, doesn’t count" : `Cost ${eur(cents(lot.cost_eur))}, worth ${eur(Number(lot.units) * s.market.price)}`,
            value: eur(gain),
            logo: b.logoOf(s.coin.chain),
            to: finds.put(b.lotSource(s.coin, lot, wallets)),
          })),
        total: { label: "Loss", value: eur(s.loss.loss) },
        link: { label: `${clean(s.market.name)} on Coingecko`, href: gecko.pageOf(s.market.id), logo: "coingecko" },
      }),
    };
  });
  const afterRef = finds.put({
    title: `Gains in ${year} after these sales`,
    figure: eur(after),
    rows: [{ label: `Sold so far in ${year}`, value: eur(soFar), logo: "taxmaxi", to: net }, ...rows],
    total: { label: `Gains in ${year}`, value: eur(after) },
  });
  return {
    found: under ? `${eur(after)} is possible` : "Not enough losses",
    data: {
      ...known,
      too_much_by: eur(soFar - limit),
      can_get_under_the_limit: under,
      the_sales: taken.map((s, i) => ({
        sell: finds.link(rows[i].label, rows[i].to),
        from_wallet: nameOf(s.wallet),
        price_now: price(s.market.price),
        loss: finds.link(eur(s.loss.loss), rows[i].to),
        cost_or_date_not_settled: s.loss.lots.some(({ lot }) => lot.state === "unknown" || b.reasonOf(lot)) || undefined,
      })),
      gains_of_the_year_after_them: finds.link(eur(after), afterRef),
      room_left_under_the_limit: under ? eur(limit - after) : undefined,
      then_the_years_gains_are: under ? "tax-free, under the limit" : "still all taxable",
      open_questions_for_the_year: report?.lines ?? 0,
      not_counted: "Swap and network fees. Prices move until the sale goes through.",
    },
    sources: finds.sources,
  };
}
