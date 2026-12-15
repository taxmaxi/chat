# TaxMaxi Chat

Ask what selling your crypto does to your German tax, before you sell.

In Germany, gains on coins held for under a year are tax-free while they stay under 1,000 € a year. At 1,000 €, all of them are taxable, not just the part above. So in December one sale can make a whole year taxable, and one loss can make it tax-free again. This app answers the questions that follow from that, for your own wallet:

> **How close am I to the 1,000 € limit?** What you have gained this year, and how much still fits.
>
> **Can I still get under it before New Year?** Once over it, which coins at a loss would bring the year back under.

Every figure in an answer opens what it is made of, down to the transaction on Solscan.

![A year over the limit, the sales that bring it back under, and what the last figure is made of](docs/limit.png)

![How much JUP can go with no extra tax](docs/sell.png)

## Try it

**[chat.taxmaxi.com](https://chat.taxmaxi.com)**

The app opens on a demo: three public Solana wallets, read as if they were one person's. The answers are live, worked out from the wallets' real history and the price of the moment. They are not scripted, so they change with the market and with what the wallets do. The screenshots show an earlier state of them.

- *How close am I to Germany's 1,000 € limit?* Then press your gains, and a sale below them.
- *How much JUP can I sell before New Year without paying tax?* Then drag the bar.
- *Is BONK up this month?* Any coin works, held or not.

To ask about your own coins, press **Connect TaxMaxi**. The app can only read: it can't sell, sign or move anything.

## How Coingecko API is used

Without a price there is no answer: whether a sale is at a gain or a loss, and whether the year stays under the limit, is decided by Coingecko's price now against what the coins cost.

| What for | Endpoint |
|---|---|
| The price of a coin the user holds, found by its contract, as any token can call itself JUP | `/coins/{platform}/contract/{address}` |
| The price and its change over a day, a week, a month and a year | `/coins/{id}` |
| A year of prices in euros, with the user's purchases on the line | `/coins/{id}/market_chart` |
| Any other coin by its name | `/search` |
| What is in the pools a coin trades in, to say when a sale may push the price down; also the price of a token with no market listing | `/onchain/networks/{network}/tokens/{address}/pools` |
| Pool values from dollars to euros | `/simple/price` |

The code is in [`server/coingecko.ts`](server/coingecko.ts). [`server/losses.ts`](server/losses.ts) uses it to find the fewest loss sales that bring a year under the limit. TaxMaxi, where the history comes from, prices past trades with Coingecko too.

## How Solana is used

- The books are a Solana wallet's whole history: swaps, staking, airdrops and transfers, read from the chain by TaxMaxi.
- Before an answer about a sale, the app asks the chain through Helius (`getSignaturesForAddress`) whether the wallet moved since it was last read, and says so if it did. See [`server/helius.ts`](server/helius.ts).
- Figures lead to their transaction on Solscan.

## Run it

You need Node 24 or newer, a Coingecko Pro API key and an Anthropic API key. A Helius key is optional.

```sh
npm install
cp .env.example .env   # then fill in the keys
npm run dev            # http://localhost:5180
```

Press **Connect TaxMaxi** and sign in with an email address. A new account is free and reads 10,000 transactions. Add a Solana wallet there, wait until it is read, and come back.

`npm test` runs the tests of the sale and loss arithmetic.

### Host a demo

```sh
docker build -t taxmaxi-chat .
docker run -p 5180:5180 -v chat-data:/data --env-file .env taxmaxi-chat
```

Set `APP_URL` to the public address and `DEMO_KEY` to a random secret, then open `/api/connect?demo=<DEMO_KEY>` once and sign in to the TaxMaxi account whose wallets everyone may see. Take `DEMO_KEY` out again afterwards: the connection stays in the volume. It must stay one container, as the connection and the day's question count live in it.

## What is new

This app was started on 10 December 2026, during the hackathon, and everything in this repository was built for it.

[TaxMaxi](https://www.taxmaxi.com) existed before. It is the tax report the wallet history and the tax rules come from, and it is not part of this repository. The app reads it through its [public API](https://www.taxmaxi.com/developers), like any other app could.

## How it works

```
question ─► Claude ─► lookups ─► TaxMaxi    history, dates, costs, the year so far
                              ├► Coingecko  prices, charts, pools
                              └► Helius     anything new on chain?
                 ◄─ figures, each with its source
```

Claude picks the lookups and writes the sentences. It never does the arithmetic: the code in `server/` and `shared/` does, and hands each figure over as a finished link to its source. A link the code didn't make is shown as plain text.

Not tax advice. Swap and network fees are not counted.

Price and on-chain data: powered by [Coingecko API](https://www.coingecko.com/en/api).
