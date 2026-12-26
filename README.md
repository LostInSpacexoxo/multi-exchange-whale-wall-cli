# multi-exchange-whale-wall-cli

```sh
npm install multi-exchange-whale-wall-cli
npx multi-exchange-whale-wall-cli --help
```

From GitHub with Node.js 22.18+ and npm

```sh
npm install github:LostInSpacexoxo/multi-exchange-whale-wall-cli
```

**Hyperliquid fee disclosure.** The Hyperliquid SDK uses referral code **SIEBLY**. It can submit a signed referral and automatically request **0.1% builder-fee approval** from a signing wallet. Orders can incur this builder fee in addition to venue fees. An API wallet may lack approval authority. Review the wallet, permissions and costs before enabling live actions, including cancellations.

**Dry run by default.** Scan and watch use public L2 data. Plan and cancel-owned stay offline unless you supply both `--live` and `--confirm` and configure the venue environment. Live orders risk loss. Hyperliquid trades perpetual contracts and can open leveraged exposure. A post-only order can be rejected or later filled. A disappearance alone cannot establish spoofing.

## Find liquidity

```sh
npx multi-exchange-whale-wall-cli scan
npx multi-exchange-whale-wall-cli scan --base ETH --venues coinbase,kraken,binance --top-n 15 --multiple 4 --min-usd 250000 --bps 8 --format json
npx multi-exchange-whale-wall-cli scan --format ndjson
npx multi-exchange-whale-wall-cli watch --base BTC --count 6 --interval-ms 5000 --window 6
```

The default is BTC across ten venues. Use an uppercase base ticker common to the selected markets. Coinbase Advanced Trade and Kraken use USD spot (BTC maps to XBT on Kraken). Hyperliquid uses the native perpetual. The other seven use USDT spot. The comparison treats USD, USDT and the perpetual quote at parity and ignores basis, fees and FX. Check asset identity before combining tickers.

- **Scan** sorts each book best first and examines up to 20 levels per side. A wall qualifies at or above `--multiple` (default 5) times the median price × size on that side in the top N, or at the optional absolute `--min-usd` threshold. The median includes the candidate.
- **Clusters** group bids as support and asks as resistance within `--bps` (default 10) of each group's lowest price. Singletons remain visible. Check the distinct venues to identify cross-venue clusters.
- **Watch** emits one NDJSON snapshot per poll, including recently missing walls with `present: false`. Omit `--count` to stream until interrupted. The interval follows each poll. History spans the last `--window` successful observations per market (default 30). Venue failures are skipped. The tracker matches the same side and exact price.
- **Scores** use fractions from 0 to 1. Persistence is the fraction of samples containing the wall. Pull rate is the fraction of transitions from a present wall that end absent, or zero without transitions. Spoof score averages pull rate and one minus persistence. Fills, changes in median and levels leaving the visible book can all register as pulls. Check observation counts before interpreting the score.
- **Output** defaults to tables for scan. JSON includes markets, errors, walls and clusters. Scan NDJSON starts with a snapshot record followed by individual wall and cluster records. Failures are isolated by venue. A bounded run with no successful books exits nonzero.

## Example output

First lines of a keyless live scan on 26 December 2026, followed by an offline dry-run plan:

```sh
npx multi-exchange-whale-wall-cli scan --base BTC --venues coinbase,kraken,binance
```

```text
2026-12-26T20:23:26.380Z  BTC  3/3 books
┌─────────┬────────────┬───────┬───────────┬───────┬──────────┬────────────┬────────────────────┬────────────────────┐
│ (index) │ venue      │ base  │ symbol    │ side  │ price    │ size       │ median             │ notional           │
├─────────┼────────────┼───────┼───────────┼───────┼──────────┼────────────┼────────────────────┼────────────────────┤
│ 0       │ 'coinbase' │ 'BTC' │ 'BTC-USD' │ 'bid' │ 49354.71 │ 0.04052082 │ 224.9925992193     │ 1999.8933200622    │
│ 1       │ 'coinbase' │ 'BTC' │ 'BTC-USD' │ 'bid' │ 49354.24 │ 0.32453483 │ 224.9925992193     │ 16017.1698881792   │
│ 2       │ 'coinbase' │ 'BTC' │ 'BTC-USD' │ 'bid' │ 49354.22 │ 0.03577064 │ 224.9925992193     │ 1765.4320361008    │
```

```sh
npx multi-exchange-whale-wall-cli plan --venue binance --base BTC --strategy front-run --side bid --wall-price 90000 --persistence 0.9 --tick 0.01 --lot 0.00001 --qty 0.000319
```

```text
{"live":false,"plan":{"venue":"binance","base":"BTC","symbol":"BTCUSDT","strategy":"front-run","wallSide":"bid","wallPrice":"90000","persistence":0.9,"side":"buy","postOnly":true,"tick":"0.01","lot":"0.00001","price":"90000.01","quantity":"0.00031","notional":"27.9000031"},"safety":{"day":"2026-12-26","session":"2026-12-26","caps":{"order":100,"session":250,"daily":500,"open":5},"used":{"daily":"0","session":"0","open":0},"checks":{"order":true,"session":true,"daily":true,"open":true}}}
```

## Preview a post-only limit

```sh
npx multi-exchange-whale-wall-cli plan --venue binance --base BTC --strategy front-run --side bid --wall-price 90000 --persistence 0.9 --tick 0.01 --lot 0.00001 --qty 0.000319
npx multi-exchange-whale-wall-cli plan --venue okx --base BTC --strategy fade --side ask --wall-price 91000 --persistence 0.2 --tick 0.1 --lot 0.00001 --qty 0.00031
npx multi-exchange-whale-wall-cli cancel-owned --venue binance
```

Use a recent watch observation for the wall price, side and persistence. **Supply the venue's current price tick and base quantity step** for this instrument. The numbers above are illustrative. Offline planning cannot check current market rules, balances, minimum size or whether an order would cross. Use plain positive decimals.

A bid gives a buy and an ask gives a sell. Front-run requires persistence ≥ 0.7 and chooses the next tick toward the spread. Fade requires persistence ≤ 0.3 and chooses the next tick behind the wall. Quantity rounds down to a lot. The first example gives a buy at 90000.01 for 0.00031 BTC, or 27.9000031 quote units. Review the JSON plan, budget usage and checks before sending.

## Live safeguards

Both order commands require **both** flags `--live --confirm` to send. Provide credentials through the process environment only. Keep withdrawal permissions disabled. The CLI accepts no key flags. Use the uppercase venue name as the prefix for `_API_KEY` and `_API_SECRET` (for example `BINANCE_API_KEY` and `BINANCE_API_SECRET`).

| Venue | Additional or alternative environment settings |
| --- | --- |
| kucoin, okx, bitget | Also set the venue's `_API_PASSPHRASE` |
| htx | Also set `HTX_ACCOUNT_ID` for the spot account |
| coinbase | Use the CDP key name and signing key as the API key and secret |
| hyperliquid | Use only `HYPERLIQUID_PRIVATE_KEY` for the signing wallet |

| Limit | Hard maximum | Lower with |
| --- | ---: | --- |
| Per order | 100 USD equivalent | `--max-order` |
| Session | 250 USD equivalent | `--max-session` |
| UTC day | 500 USD equivalent | `--max-daily` |
| Open or pending orders | 5 | `--max-open` |

SQLite reserves the rounded notional and one slot before submission. The default session name is the UTC date. Use `--session NAME` to share a named budget across invocations, including across days. Daily and open limits span sessions and venues. Lower limits apply to the current invocation. Cancelling releases a slot after a successful venue acknowledgement and never refunds notional.

Keep a single trusted local journal at `~/.whale-wall/orders.sqlite` or consistently pass the same `--journal FILE`. Changing or deleting it breaks budget continuity and ownership tracking. Limits cover this journal only. Pending submissions and interrupted cancellations retain their slots. The tool does not automatically reconcile fills or ambiguous requests. Verify actual order status at the venue before retrying or reconciling records. A cancel acknowledgement may precede the final venue state.

Dry cancellation lists journaled open IDs for the venue across credentials. Live cancellation further restricts those IDs to the same credential fingerprint and HTX account where applicable. Rotating keys can prevent cancellation through this tool. No arbitrary order ID or exchange-wide cancellation is supported.

## Typed ESM

```ts
import {
  fetchBooks, detectWalls, clusterWalls, WallTracker, executeOrder,
} from "multi-exchange-whale-wall-cli";

const tracker = new WallTracker(10, { multiple: 4 });
const { books, errors } = await fetchBooks("BTC", ["binance", "okx"]);
const walls = books.flatMap(book => detectWalls(book, { multiple: 4 }));
console.log(errors, clusterWalls(walls, 8));
// Reuse the tracker across polls and feed each successful book once.
for (const book of books) console.log(tracker.observe(book));

const preview = await executeOrder({
  venue: "binance", base: "BTC", strategy: "front-run", side: "bid",
  wallPrice: "90000", persistence: 0.9, tick: "0.01", lot: "0.00001",
  quantity: "0.000319",
});
console.log(preview.plan, preview.safety);
```

Use `fetchBook(venue, base)` for a single market and `planOrder(input)` for pure rounding. The library's `executeOrder(input, options)` and `cancelOwned(venue, options)` require `live: true`, `confirm: true` and environment credentials for signed requests. Options include `journal`, `session` and lower `caps`. The same Hyperliquid referral and builder approval apply.

## SDKs

This project uses the Siebly SDKs because they are easy to use: they provide consistent signing, reconnect handling, and TypeScript types. This version polls REST snapshots. Signed placement and cancellation use the SDK clients with their built-in broker, referral and builder attribution intact.

| Venue | npm | Source |
| --- | --- | --- |
| gateio | [gateio-api](https://www.npmjs.com/package/gateio-api) | [GitHub](https://github.com/sieblyio/gateio-api) |
| kucoin | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [GitHub](https://github.com/sieblyio/kucoin-api) |
| coinbase | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [GitHub](https://github.com/sieblyio/coinbase-api) |
| hyperliquid | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [GitHub](https://github.com/sieblyio/hyperliquid-api) |
| kraken | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [GitHub](https://github.com/sieblyio/kraken-api) |
| htx | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [GitHub](https://github.com/sieblyio/htx-api) |
| binance | [binance](https://www.npmjs.com/package/binance) | [GitHub](https://github.com/sieblyio/binance) |
| bybit | [bybit-api](https://www.npmjs.com/package/bybit-api) | [GitHub](https://github.com/sieblyio/bybit-api) |
| okx | [okx-api](https://www.npmjs.com/package/okx-api) | [GitHub](https://github.com/sieblyio/okx-api) |
| bitget | [bitget-api](https://www.npmjs.com/package/bitget-api) | [GitHub](https://github.com/sieblyio/bitget-api) |

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Offline tests redirect SDK traffic to a loopback HTTP server and generate temporary signing material in memory. Package verification needs npm registry access and tar. It scans the archive, installs it in a temporary directory and checks CLI help, ESM and strict TypeScript usage.

Only `RUN_LIVE_TESTS=1 npm run test:live` enables the optional live smoke suite. It checks all ten public books without credentials, prints PASS or FAIL per venue and exits nonzero on any failure. No orders are sent by the suite.

MIT licensed. No telemetry or postinstall scripts.
