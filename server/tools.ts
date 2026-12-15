import { tool, type ToolSet } from "ai";
import { createHash } from "node:crypto";
import { z } from "zod";
import { amount, day, eur, percent, price } from "../shared/format.ts";
import type { Found, ToolName } from "../shared/messages.ts";
import { freeFirst, gainRef, most, sell, stepFor, yearRef, type Sale } from "../shared/sale.ts";
import type { Source } from "../shared/source.ts";
import * as b from "./books.ts";
import * as gecko from "./coingecko.ts";
import { config } from "./config.ts";
import { getUnderLimit } from "./losses.ts";
import * as helius from "./helius.ts";
import * as tm from "./taxmaxi.ts";

const { cents, clean, nameOf, Finds } = b;
const today = () => day(new Date());

/** A coin the user holds, by symbol or name; the one worth most when several share it. */
function heldCoin(coins: tm.Coin[], name: string) {
  const is = (s: string) => clean(s).toLowerCase() === clean(name).toLowerCase();
  return b.real(coins).filter((c) => is(c.symbol) || is(c.name) || is(c.coin)).sort((x, y) => b.worth(y) - b.worth(x));
}

function chartSource(m: gecko.Market, prices: [number, number][], bought: string[]): Source {
  return {
    title: `${clean(m.symbol)} price`,
    figure: price(m.price),
    chart: { symbol: clean(m.symbol), prices: [...prices.filter(([at]) => at < Date.parse(m.at)), [Date.parse(m.at), m.price]], bought },
    link: { label: `${clean(m.name)} on Coingecko`, href: gecko.pageOf(m.id), logo: "coingecko" },
  };
}

/** A sale worth more than this share of a coin's pools is likely to move its price. */
const THIN = 0.02;

const poolSource = (symbol: string, pools: gecko.Pools): Source => ({
  title: `In pools that trade ${symbol}`,
  figure: eur(pools.liquidity),
  say: "The less there is, the more a sale pushes the price down while it goes through.",
  rows: pools.deepest.map((p) => ({ label: clean(p.name.replace("/", "and")), value: eur(p.liquidity), logo: "coingecko" })),
  link: { label: "The deepest pool on GeckoTerminal", href: pools.deepest[0].href, logo: "coingecko" },
});

const boughtDays = (coin?: tm.Coin) => [...new Set((coin?.lots ?? []).filter((l) => l.kind === "bought" && l.acquired).map((l) => l.acquired))];

const coin = z.string().describe("The coin's symbol or name, like JUP");
const year = z.number().int().describe("A calendar year, like 2026");

export function toolsFor(session: string): ToolSet {
  // Only data goes to the model: the sources behind it are the screen's.
  const make = <I extends z.ZodType>(description: string, inputSchema: I, execute: (input: z.infer<I>) => Promise<Found>) =>
    tool({
      description,
      inputSchema: inputSchema as z.ZodType<z.infer<I>>,
      execute: (input: z.infer<I>) => execute(input),
      toModelOutput: ({ output }: { output: Found }) => ({ type: "text" as const, value: JSON.stringify(output.data) }),
    } as never);

  const all: Partial<Record<ToolName, ToolSet[string]>> = {
    holdings: make(
      "What the user holds, coin by coin: how much is already tax-free, how much is not, and when the rest turns tax-free. Name a coin to get each purchase of it. For what a sale would do, use what_if_sell instead.",
      z.object({ coin: coin.optional() }),
      async (input) => {
        const finds = new Finds();
        const [held, wallets] = await Promise.all([tm.holdings(session), tm.wallets(session)]);
        const coins = input.coin ? heldCoin(held.coins, input.coin) : b.real(held.coins);
        const data = coins.slice(0, 30).map((c) => {
          const units = (state: string) => c.lots.filter((l) => l.state === state).reduce((sum, l) => sum + Number(l.units), 0);
          const source = finds.put(b.coinSource(finds, c, wallets));
          return {
            coin: clean(c.symbol),
            on: c.chain,
            held: finds.link(`${amount(Number(c.units))} ${clean(c.symbol)}`, source),
            worth: c.value_eur ? finds.link(eur(cents(c.value_eur)), source) : "no price",
            tax_free: amount(units("tax_free")),
            held_under_a_year: amount(units("taxable")),
            waits_on_an_open_question: amount(units("unknown")),
            next_tax_free: c.lots.filter((l) => l.state === "taxable").sort((x, y) => x.tax_free_on.localeCompare(y.tax_free_on)).slice(0, 3).map((l) => finds.link(`${amount(Number(l.units))} on ${day(l.tax_free_on)}`, b.lotSource(c, l, wallets))),
            ...(input.coin && {
              purchases_first_sold_first: c.lots.slice(0, 40).map((l) => ({
                lot: finds.link(`${amount(Number(l.units))} ${clean(c.symbol)}`, b.lotSource(c, l, wallets)),
                wallet: nameOf(wallets.find((w) => w.id === l.wallet)),
                came: l.kind,
                on: day(l.acquired),
                cost: eur(cents(l.cost_eur)),
                state: l.state,
                tax_free_on: l.tax_free_on ? day(l.tax_free_on) : "",
                note: b.reasonOf(l),
              })),
            }),
          };
        });
        const found = !data.length ? "None held" : input.coin ? `${amount(Number(coins[0].units))} ${clean(coins[0].symbol)}` : `${coins.length} coin${coins.length === 1 ? "" : "s"}`;
        return { found, data: { today: day(held.day), coins: data }, sources: finds.sources };
      },
    ),

    what_if_sell: make(
      "What selling or swapping a coin today would do to the user's tax year, at Coingecko's price now. Gives the amount asked about, the most they can sell with no tax, and everything they hold. Leave units out when the user names no amount. The screen shows a slider for it under your answer, so call it once for a question, not once for each amount.",
      z.object({ coin, units: z.number().positive().optional().describe("How many coins to sell"), wallet: z.string().optional().describe("The name of the wallet to sell from, when the user names one") }),
      async (input) => {
        const finds = new Finds();
        const [held, wallets, years] = await Promise.all([tm.holdings(session), tm.wallets(session), tm.years(session)]);
        const matches = heldCoin(held.coins, input.coin);
        if (!matches.length) throw new Error(`The user holds no ${clean(input.coin)}.`);
        // First bought first sold is counted in each wallet on its own.
        const spots = matches
          .flatMap((c) => [...new Set(c.lots.map((l) => l.wallet))].map((id) => ({ coin: c, wallet: wallets.find((w) => w.id === id), lots: c.lots.filter((l) => l.wallet === id && Number(l.units) > 0) })))
          .map((s) => ({ ...s, held: Number(s.lots.reduce((sum, l) => sum + Number(l.units), 0).toFixed(9)) }))
          .filter((s) => s.held > 0)
          .sort((x, y) => y.held - x.held);
        const spot = input.wallet ? spots.find((s) => nameOf(s.wallet).toLowerCase() === input.wallet!.toLowerCase()) : spots[0];
        if (!spot) throw new Error(`That wallet holds none. It is in: ${spots.map((s) => nameOf(s.wallet)).join(", ")}.`);

        const symbol = clean(spot.coin.symbol);
        // Where it trades on chain is extra: an answer never waits on it failing.
        const [now, pools] = await Promise.all([
          gecko.marketOfHeld(spot.coin),
          gecko.poolsOfHeld(spot.coin).catch((err) => (console.error("coingecko: pools", err), null)),
        ]);
        const each = now?.price || pools?.price || cents(spot.coin.price_eur);
        if (!each) throw new Error(`Nobody gives ${symbol} a price now, so a sale can't be worked out.`);
        const priceRef = finds.put(
          now
            ? chartSource(now, await gecko.yearOfPrices(now.id), boughtDays(spot.coin))
            : pools
              ? { ...poolSource(symbol, pools), title: `${symbol} price`, figure: price(each), say: "The price in its deepest pool on chain, as Coingecko lists no market for it." }
              : { title: `${symbol} price`, figure: price(each), say: "The last price TaxMaxi has for it." },
        );

        const running = Number(held.day.slice(0, 4));
        const report = years.find((y) => y.year === running);
        const soFar = cents(held.year_so_far_eur);
        const limit = cents(held.limit_eur);
        const { net } = await b.yearSources(finds, session, running, soFar);
        const limitRef = finds.put(b.limitSource(limit));
        const sale: Sale = {
          id: "",
          symbol,
          logo: b.picture(spot.coin),
          wallet: nameOf(spot.wallet),
          units: 0,
          held: spot.held,
          step: stepFor(spot.held),
          price: each,
          lots: spot.lots.map((l) => ({
            units: Number(l.units),
            cost: cents(l.cost_eur),
            state: l.state === "tax_free" ? "free" : l.state === "taxable" ? "taxed" : "unsure",
            acquired: l.acquired,
            ref: finds.put(b.lotSource(spot.coin, l, wallets)),
          })),
          year: running,
          soFar,
          limit,
          refs: { price: priceRef, soFar: net, limit: limitRef },
        };
        sale.id = createHash("sha256").update(JSON.stringify(sale)).digest("hex").slice(0, 8);
        const top = most(sale);
        const free = freeFirst(sale);
        sale.units = Math.min(input.units ?? top ?? (free || sale.held), sale.held);

        const said = (units: number) => {
          const s = sell(sale, units);
          return {
            sell: finds.link(`${amount(units)} ${symbol}`, yearRef(sale, units)),
            worth: eur(s.proceeds),
            tax_free_units: amount(s.free),
            units_held_under_a_year: amount(s.taxedUnits),
            units_with_an_open_question: amount(s.unsure),
            adds_to_the_years_gains: finds.link(eur(s.gain), gainRef(sale, units)),
            gains_of_the_year_after_it: finds.link(eur(s.year), yearRef(sale, units)),
            the_years_gains_are: s.over ? "all taxable, at or over the limit" : s.year < 0 ? "a loss, nothing to tax" : "tax-free, under the limit",
          };
        };
        return {
          found: `${price(each)} each`,
          data: {
            today: day(held.day),
            from_wallet: nameOf(spot.wallet),
            held_there: `${amount(sale.held)} ${symbol}`,
            also_held_in: spots.filter((s) => s !== spot).map((s) => `${nameOf(s.wallet)}: ${amount(s.held)} ${clean(s.coin.symbol)}`),
            price_now: finds.link(price(each), priceRef),
            ...(pools && {
              in_pools_on_chain: finds.link(eur(pools.liquidity), poolSource(symbol, pools)),
              the_sale_may_push_the_price_down: sale.units * each > pools.liquidity * THIN,
            }),
            gains_of_the_year_so_far: finds.link(eur(soFar), net),
            limit: finds.link(eur(limit), limitRef),
            already_over_the_limit: Math.round(soFar) >= limit,
            ...(input.units && { asked: input.units > sale.held ? `The user asked about ${amount(input.units)} but that wallet holds less.` : said(sale.units) }),
            the_most_with_no_tax_on_the_years_gains: top === null ? "No amount from this wallet: the year is over the limit already, and selling this coin from here does not bring it back under. This says nothing about other coins or wallets." : said(top),
            the_most_that_adds_nothing_as_held_over_a_year: free ? said(free) : "None of it comes first in line and has been held for over a year.",
            everything: said(sale.held),
            open_questions_for_the_year: report?.lines ?? 0,
            not_counted: "Swap and network fees.",
          },
          sources: finds.sources,
          sale,
        };
      },
    ),

    get_under_limit: make(
      "Where the running year stands against the limit for gains: how much room is left under it, or, once over it, whether selling coins that are at a loss now, at Coingecko's prices, can still bring it under: which coins, how many, and what the year comes to. Use it when the user asks how close the limit is, how to get under it, pay less tax this year or use their losses.",
      z.object({}),
      () => getUnderLimit(session),
    ),

    tax_year: make(
      "The user's tax years as TaxMaxi reads them: gains, losses, staking income, what is taxable, and how many questions are still open. Name a year to also get its sales, the biggest first.",
      z.object({ year: year.optional() }),
      async (input) => {
        const finds = new Finds();
        const years = (await tm.years(session)).filter((y) => !input.year || y.year === input.year);
        if (!years.length) return { found: "Nothing that year", data: { today: today(), note: "TaxMaxi has nothing for that year." }, sources: {} };
        const data = await Promise.all(
          years.map(async (y) => {
            const f = y.figures;
            const base = { year: y.year, still_running: y.running, open_questions: y.lines, final: y.ready };
            const sales = (refs: Awaited<ReturnType<typeof b.yearSources>>) =>
              input.year && {
                sales_biggest_first: refs.sales
                  .toSorted((x, z) => Math.abs(z.cents) - Math.abs(x.cents))
                  .slice(0, 15)
                  .map((p) => ({ what: b.whatHappened(p.t), on: day(p.t.time), result: finds.link(eur(p.cents), b.txSource(p.t, refs.wallets)), open_question: p.leg.provisional || undefined, what_was_paid_is_partly_unknown: b.costUnknown(p.leg) || undefined })),
                number_of_sales: refs.sales.length,
                about_swaps: finds.link("a swap is a sale", b.swapSource),
              };
            // The running year's gains so far are free, its report is not.
            if (!f && y.running) {
              const held = await tm.holdings(session);
              if (held.year_so_far_eur) {
                const [net, limit] = [cents(held.year_so_far_eur), cents(held.limit_eur)];
                const refs = await b.yearSources(finds, session, y.year, net);
                return {
                  ...base,
                  gains_less_losses_so_far: finds.link(eur(net), refs.net),
                  limit_for_gains: finds.link(eur(limit), b.limitSource(limit)),
                  gains_are: net <= 0 ? "a loss or nothing, not taxed" : Math.round(net) < limit ? "tax-free, under the limit" : "all taxable, at or over the limit",
                  staking_and_other_income: "in the year's report in TaxMaxi",
                  ...sales(refs),
                };
              }
            }
            // A year not bought: its taxable total and each sale are free, the report's other totals are not.
            if (!f)
              return {
                ...base,
                taxable_amount_not_the_tax: y.taxable_eur ? eur(cents(y.taxable_eur)) : "not known",
                ...(y.figures_withheld === "read_stops" ? { note: "TaxMaxi hasn't read this year to its end, so sales may be missing. Buying the year there reads the rest." } : { other_totals: "in the year's report in TaxMaxi. Say so only if the user asks for a total that isn't here." }),
                ...(input.year && sales(await b.yearSources(finds, session, y.year, null))),
              };
            const net = cents(f.private_sales.net_eur);
            const income = cents(f.other_income.income_eur);
            const refs = await b.yearSources(finds, session, y.year, net, income);
            return {
              ...base,
              gains_less_losses: finds.link(eur(net), refs.net),
              gains: eur(cents(f.private_sales.gains_eur)),
              losses: eur(cents(f.private_sales.losses_eur)),
              tax_free_result_of_coins_held_over_a_year: eur(cents(f.private_sales.tax_free_eur)),
              limit_for_gains: finds.link(eur(cents(f.private_sales.limit_eur)), b.limitSource(cents(f.private_sales.limit_eur))),
              gains_are: net <= 0 ? "a loss or nothing, not taxed" : f.private_sales.under_limit ? "tax-free, under the limit" : "all taxable, at or over the limit",
              staking_and_other_income: finds.link(eur(income), refs.income),
              limit_for_income: finds.link(eur(cents(f.other_income.limit_eur)), b.incomeLimitSource(cents(f.other_income.limit_eur))),
              income_is: f.other_income.under_limit ? "tax-free, under the limit" : "all taxable, at or over the limit",
              taxable_amount_not_the_tax: eur(cents(f.taxable_eur)),
              ...(f.capital_income ? { leveraged_positions: "There are some, counted apart. Their figures are in TaxMaxi." } : {}),
              ...(y.lines > 0 && { answers_can_lower_it_to: y.low_eur && !y.unread_lines && !y.low_unknown_lines ? eur(cents(y.low_eur)) : "not known", answers_can_raise_it_to: y.high_eur && !y.unread_lines ? eur(cents(y.high_eur)) : "not known" }),
              ...sales(refs),
            };
          }),
        );
        const [first] = years;
        const found = input.year && first.figures ? `${eur(cents(first.figures.private_sales.net_eur))} in gains` : `${years.length} year${years.length === 1 ? "" : "s"}`;
        return { found, data: { today: today(), years: data }, sources: finds.sources };
      },
    ),

    transactions: make(
      "The user's transactions, newest first, with what each means for tax. Filter by coin, kind and date; total says how many match.",
      z.object({
        coin: coin.optional(),
        kind: z.enum(["swap", "received", "sent", "mint", "staking", "liquidity", "lending"]).optional(),
        from: z.iso.date().optional().describe("The first day, like 2026-05-01"),
        until: z.iso.date().optional().describe("The last day"),
        limit: z.number().int().min(1).max(40).optional().describe("How many to give, 15 if left out"),
      }),
      async (input) => {
        const finds = new Finds();
        const wallets = await tm.wallets(session);
        const query: Record<string, string> = { limit: String(input.limit ?? 15) };
        if (input.kind) query.kind = input.kind;
        if (input.from || input.until) query.date = `${input.from ?? "2009-01-01"}..${input.until ?? new Date().toISOString().slice(0, 10)}`;
        if (input.coin) {
          const { coins } = await tm.get<{ coins: { key: string; symbol: string }[] }>(session, "/transactions/filters");
          const known = coins.find((c) => clean(c.symbol).toLowerCase() === clean(input.coin!).toLowerCase());
          if (!known) return { found: "None", data: { today: today(), total: 0, note: `No transaction with ${clean(input.coin)}.` }, sources: {} };
          query.coin = known.key;
        }
        const page = await tm.transactions(session, query);
        await b.learnPictures(session, page.transactions);
        return {
          found: `${page.total} found`,
          data: {
            today: today(),
            total: page.total,
            about_swaps: finds.link("a swap is a sale", b.swapSource),
            transactions: page.transactions.map((t) => {
              const source = finds.put(b.txSource(t, wallets));
              return {
                what: finds.link(b.whatHappened(t), source),
                on: day(t.time),
                wallet: nameOf(wallets.find((w) => w.id === t.wallet)),
                worth: t.value_eur ? eur(cents(t.value_eur)) : "no price",
                open_question: t.question?.state === "open" || t.question?.state === "waiting" || undefined,
                for_tax: t.legs.filter((l) => l.kind !== "fee").slice(0, 6).map((l) => ({ coin: `${amount(Number(l.amount))} ${clean(l.symbol)}`, reads_as: b.treatments[l.treatment] ?? "not read yet", ...(l.result_eur && l.treatment !== "cost" && { result: finds.link(eur(cents(l.result_eur)), source) }), may_change: l.provisional || undefined, what_was_paid_is_partly_unknown: b.costUnknown(l) || undefined })),
              };
            }),
          },
          sources: finds.sources,
        };
      },
    ),

    open_questions: make(
      "What TaxMaxi still needs to hear from the user before a year is final, the ones that can move the tax most first. The user answers them in TaxMaxi, not here.",
      z.object({ year: year.optional() }),
      async (input) => {
        const finds = new Finds();
        const [years, questions, wallets] = await Promise.all([tm.years(session), tm.questions(session), tm.wallets(session)]);
        const of = input.year ?? years.find((y) => y.lines > 0)?.year;
        const open = questions
          .filter((q) => of && q.holds?.includes(of))
          .map((q) => ({ q, share: q.share?.find((s) => s.year === of) }))
          .map((o) => ({ ...o, spread: o.share ? cents(o.share.high_eur) - cents(o.share.low_eur) : -1 }))
          .sort((x, y) => y.spread - x.spread);
        await b.learnPictures(session, open.slice(0, 15).flatMap((o) => o.q.rows ?? []));
        const asks = ({ q }: (typeof open)[number]) => {
          const who = q.counterparty_name ? clean(q.counterparty_name) : q.counterparty ? `${q.counterparty.slice(0, 4)}…${q.counterparty.slice(-4)}` : "";
          if (q.kind === "address") return `Whose address is ${who}?`;
          if (q.kind === "exchange") return `Do you have an account at ${who}?`;
          if (q.kind === "price") return "A price is missing";
          return `What happened: ${q.rows?.[0] ? b.whatHappened(q.rows[0]) : q.kind.replaceAll("_", " ")}`;
        };
        const data = open.slice(0, 15).map((o) => {
          const rows = o.q.rows ?? [];
          const left = o.q.transactions.length - rows.length;
          const source: Source = {
            title: asks(o),
            figure: o.q.value_eur ? eur(cents(o.q.value_eur)) : "No price",
            rows: [
              ...rows.map((t) => ({ label: b.whatHappened(t), note: day(t.time), value: t.value_eur ? eur(cents(t.value_eur)) : "", logo: b.mainPicture(t), to: finds.put(b.txSource(t, wallets)) })),
              ...(left > 0 ? [{ label: `${left} more in TaxMaxi`, value: "", logo: "taxmaxi" }] : []),
            ],
            link: { label: "Answer in TaxMaxi", href: config.taxmaxi, logo: "taxmaxi" },
          };
          return {
            question: asks(o),
            moved: finds.link(source.figure, source),
            transactions: o.q.transactions.length,
            first_seen: rows.length ? day(rows.at(-1)!.time) : "",
            can_move_the_taxable_amount_between: o.share ? [eur(cents(o.share.low_eur)), eur(cents(o.share.high_eur))] : "not known",
          };
        });
        return { found: open.length ? `${open.length} for ${of}` : "Nothing open", data: { today: today(), year: of, number: open.length, questions: data }, sources: finds.sources };
      },
    ),

    market: make(
      "What a coin is worth now and how its price moved, from Coingecko. Works for coins the user doesn't hold too. Not needed beside what_if_sell, which has the price.",
      z.object({ coin }),
      async (input) => {
        const finds = new Finds();
        const [mine] = heldCoin((await tm.holdings(session)).coins, input.coin);
        const m = mine ? await gecko.marketOfHeld(mine) : await gecko.marketNamed(input.coin);
        if (!m) return { found: "No price", data: { note: `Coingecko has no price for ${clean(input.coin)}.` }, sources: {} };
        const ref = finds.put(chartSource(m, await gecko.yearOfPrices(m.id), boughtDays(mine)));
        const change = (c: number | null) => (c === null ? "not known" : finds.link(percent(c), ref));
        return {
          found: price(m.price),
          data: { today: today(), coin: clean(m.name), symbol: clean(m.symbol), the_user_holds_it: Boolean(mine), price: finds.link(price(m.price), ref), change: { day: change(m.change.day), week: change(m.change.week), month: change(m.change.month), year: change(m.change.year) }, market_cap_rank: m.rank },
          sources: finds.sources,
        };
      },
    ),
  };

  if (config.helius) {
    all.new_activity = make(
      "Whether the user's Solana wallets moved after TaxMaxi last read them, asked of the chain through Helius. Use it beside what_if_sell, and whenever the answer depends on the books being up to date.",
      z.object({}),
      async () => {
        const wallets = (await tm.wallets(session)).filter((w) => w.chain === "solana" && w.kind === "wallet" && w.synced_at);
        const finds = new Finds();
        const checked = await Promise.all(wallets.map(async (w) => ({ w, news: await helius.since(w.address || w.id, w.synced_at!) })));
        const total = checked.reduce((sum, c) => sum + c.news.length, 0);
        return {
          found: total ? `${total} new` : "Nothing new",
          data: {
            wallets: checked.map(({ w, news }) => ({
              wallet: nameOf(w),
              last_read: day(w.synced_at!),
              new_transactions: news.length
                ? finds.link(news.length === helius.MOST ? `${news.length} or more` : String(news.length), {
                    title: `New in ${nameOf(w)} since ${day(w.synced_at!)}`,
                    figure: String(news.length),
                    say: "TaxMaxi hasn’t read these yet. Sync the wallet there to count them.",
                    events: news.slice(0, 8).map((n) => ({ day: day(n.at), what: `${n.id.slice(0, 4)}…${n.id.slice(-4)}`, logo: "solana" })),
                    link: { label: "Sync in TaxMaxi", href: config.taxmaxi, logo: "taxmaxi" },
                  })
                : 0,
            })),
            note: total ? "The books miss these until the user syncs in TaxMaxi. They may be spam or dust." : "The books are up to date.",
          },
          sources: finds.sources,
        };
      },
    );
  }
  return all as ToolSet;
}
