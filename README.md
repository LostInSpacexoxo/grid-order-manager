# grid-order-manager

```sh
npm install grid-order-manager
# or run directly
npx grid-order-manager --help
# or from GitHub
npm install github:LostInSpacexoxo/grid-order-manager
```

Plan arithmetic or geometric limit order grids for spot and linear perpetual markets. The Node 22+ ESM library and CLI default to dry-run. A plan includes the native instrument, its trading increments, both sides of the book, rounded orders, reserves and fee-adjusted spacing.

## Plan a grid offline

```sh
npx grid-order-manager plan --exchange gateio --market spot --symbol BTC/USDT --lower 48000 --upper 52000 --grids 5 --mode arithmetic --quote-per-grid 25 --fixture
```

```text
gateio spot BTC_USDT | arithmetic | midpoint 50000 USDT
Level  Side  Price  Quantity  Notional  Status
1      buy   48000  0.00052   24.96     planned
2      buy   49000  0.00051   24.99     planned
3      sell  50000  0.0005    25        near_mid
4      sell  51000  0.00049   24.99     planned
5      sell  52000  0.00048   24.96     planned
Reserve: 49.95 USDT for buys, 0.00097 BTC for sells
Planned notional: 99.9 USDT | Cap blocked: false
Adjacent levels  Gross %         Net %
1-2              2.083333333333  1.883333333333
2-3              2.040816326531  1.840816326531
3-4              2               1.8
4-5              1.960784313725  1.760784313725
```

Use `--format json` for machine-readable results. Remove `--fixture` for keyless market data. The fixture symbols appear in the ESM example below. Live lookups support other active instruments with supported trading rules.

| Option | Meaning | Default |
| --- | --- | --- |
| `--market`, `--mode` | `spot` or `perp`, and `arithmetic` or `geometric` | `spot`, `arithmetic` |
| `--lower`, `--upper`, `--grids` | Positive endpoints before rounding and number of levels including both endpoints | Required, 2–50 levels |
| `--quote-per-grid`, `--total-quote` | Quote currency per order, or a budget divided equally across **all** levels before skips | Supply exactly one |
| `--maker-fee-bps` | Maker fee assumption per side in basis points | 10 |
| `--mid-buffer-bps` | Exclude levels within this distance on either side of the midpoint, including the boundary | 5 |
| `--max-order-notional` | Maximum quote notional of one order | 100 |
| `--max-total-notional` | Maximum simultaneous quote notional for this grid | 500 |
| `--max-open-orders` | Maximum simultaneous managed orders for this grid | 10 |

Pass prices, budgets, fee rates and notional caps as **decimal strings** in the API. Buy prices round down, sell prices round up, and quantities round down to whole lots. Perpetual quantities are native contracts. Order notional equals price × quantity × contract size. The sell reserve is the base or contract quantity offered for sale. A perp account’s actual margin requirement depends on its venue and account settings.

For adjacent rounded prices, gross spacing is `100 × (upper − lower) / lower`. The net spacing estimate subtracts twice the maker fee in percentage points. Percentages display up to 12 decimal places. Each JSON spread also gives gross and net quote profit for buying the lower level’s quantity and selling it at the next level. Net quote profit deducts the configured maker fee from each leg’s own notional. Skips identify a price inside the buffer (`near_mid`), a repeated price (`duplicate_tick`), an order below the minimum lot or notional (`below_venue_min`), or an order exceeding a cap or the venue size ceiling (`cap_blocked`). Reserve totals count only planned rows. Skipped capital stays unallocated. A cap violation blocks the entire live grid.

## ESM across the six exchanges

```js
import { planGrid } from 'grid-order-manager';

const symbols = {
  gateio: ['BTC/USDT', 'BTC/USDT'],
  kucoin: ['BTC/USDT', 'BTC/USDT'],
  coinbase: ['BTC/USD', 'BTC-PERP'],
  kraken: ['BTC/USD', 'BTC/USD'],
  htx: ['BTC/USDT', 'BTC/USDT'],
  hyperliquid: ['UBTC/USDC', 'BTC/USDC'],
};

for (const [exchange, [spot, perp]] of Object.entries(symbols)) {
  for (const [market, symbol] of [['spot', spot], ['perp', perp]]) {
    const plan = await planGrid({
      exchange, market, symbol, fixture: true, mode: 'geometric',
      lowerPrice: '48000', upperPrice: '52000', grids: 3, totalQuote: '300',
    });
    console.log(exchange, market, plan.instrument, plan.totalPlannedNotional, plan.quote);
  }
}
```

```text
gateio spot BTC_USDT 299.5998 USDT
gateio perp BTC_USDT 294.7198 USDT
kucoin spot BTC-USDT 299.999375968 USDT
kucoin perp XBTUSDTM 247.9198 USDT
coinbase spot BTC-USD 299.999375968 USD
coinbase perp BTC_USDC-PERPETUAL 294.7198 USDC
kraken spot XBTUSD 299.99921584 USD
kraken perp PF_XBTUSD 294.719 USD
htx spot btcusdt 299.94991998 USDT
htx perp BTC-USDT 247.9198 USDT
hyperliquid spot @142 299.598 USDC
hyperliquid perp BTC 299.598 USDC
```

`fetchMarketContext({ exchange, market, symbol, fixture })` returns the bid, ask, midpoint, price tick or significant-figure rule, lot step, contract size and venue bounds. Coinbase perp accepts `BTC/USD`, `BTC-PERP` and `BTC/USDC` for the USDC-quoted linear contract. Use the returned `quote` and `instrument` for accounting. Coinbase routes international perpetuals through its Global Derivatives gateway. [Coinbase API reference](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/rest-api/introduction)

## Run, inspect and cancel

Preview the initial orders and read the journal offline.

```sh
npx grid-order-manager run --exchange gateio --symbol BTC/USDT --lower 48000 --upper 52000 --grids 5 --quote-per-grid 25 --fixture --journal ./preview.jsonl
npx grid-order-manager status --journal ./preview.jsonl --format json
```

The following commands use an exchange account. Use a fresh journal for each grid.

```sh
npx grid-order-manager run --exchange gateio --market spot --symbol BTC/USDT --lower 48000 --upper 52000 --grids 5 --quote-per-grid 25 --live --journal ./grid.jsonl --cycles 5 --poll-ms 3000 --max-runtime-ms 60000 --cancel-on-exit
npx grid-order-manager status --journal ./grid.jsonl
npx grid-order-manager cancel --journal ./grid.jsonl --live
```

The library equivalents are `executeGrid(input, options)`, `journalStatus(path)` and `cancelManagedGrid(path, { live: true })`. Execution options are `live`, `journal`, `cycles`, `maxCycles`, `pollMs`, `maxRuntimeMs`, `cancelOnExit` and an optional `AbortSignal`. Live mode requires environment credentials, public market prices and a journal.

**Initial placement.** Every order uses the venue’s post-only limit instruction and a unique native client tag. Placement-only mode returns after acknowledgements and leaves orders resting. `--cancel-on-exit` also requests cleanup on normal return or error. Unconfirmed intents count toward exposure. Caps cover outstanding orders in this journal. Other journals, unrelated account orders, existing positions and available balances are outside those totals.

**Cycling.** `--cycles N` supervises up to N completed round trips across the journal. `--max-cycles` is the hard ceiling (default 10). After a full fill, the manager offers the same quantity at the immediately adjacent price, up for a filled buy and down for a filled sell. A counter may use a level initially skipped near the midpoint. The executor checks size, minimum notional, remaining notional capacity and available order slots before each send. A partially filled order waits for completion. An out-of-range or duplicate-priced neighbor has no counter.

**Shutdown.** Polling defaults to 3000 ms, with a default runtime limit of 60000 ms. Supplying `--max-runtime-ms` alone monitors the initial orders through the deadline. The deadline, SIGINT, SIGTERM and an API abort stop new placements and request scoped cancellation. In-flight requests finish before cleanup. Each cancel checks the native instrument, client tag and known venue ID, targets that order, then reads it back to confirm its terminal state. Filled inventory or a perp position can remain after cancellation.

## Journal and recovery

The JSONL journal stores the frozen plan, dry/live mode, account fingerprint, order and counter intents, acknowledgements, observed fills and shutdown events. Each record links to the previous checksum. The writer holds a local lock, sets file permissions to `0600` and flushes each intent to disk before calling the exchange. Keep journals on a trusted local filesystem.

- Run `status` while the manager is running or after an interruption. It shows the last recorded observations. JSON output includes level indexes, order ancestry, open IDs, unconfirmed client IDs, completed cycles and realized grid profit in the quote currency.
- Gross realized profit pairs filled counter quantity with its opening fill. Net uses the configured maker rate on the actual matched notionals of both legs. Resting post-only prices supply the execution price for venues whose status response only reports the limit price. Funding, rebates, exchange fee tiers and unmatched inventory require separate accounting.
- To resume, rerun the same command with the original journal, account identity, cycle cap and grid inputs. The manager reuses recorded prices, reconciles pending IDs and submits only missing intents. The writer discards a torn final record. A bad checksum on a complete record stops recovery. Linux and Windows release the lock on process death. On macOS, a forced kill may leave a grid-manager socket in the temporary directory. Verify the writer has exited before removing its stale socket.
- If a submission timed out, the venue may have accepted it. The manager searches for the persisted client tag and stops when the venue cannot confirm ownership or history. Use the journal’s client ID to reconcile the order at the venue before starting another grid.
- Stop the active writer before using `cancel`. An interrupted cleanup resumes as cleanup. A stopped journal is terminal. API key rotation changes the fingerprint on key-based venues, so complete cleanup before retiring that key.

## Exchanges and credentials

This package uses the Siebly TypeScript SDKs because they are easy to use. They provide typed request/response models, request signing and WebSocket reconnects. The grid manager uses REST polling. Supply live credentials only through the environment.

| Exchange | Live environment variables | SDK |
| --- | --- | --- |
| Gate | `GATEIO_API_KEY`, `GATEIO_API_SECRET` | [npm](https://www.npmjs.com/package/gateio-api) · [GitHub](https://github.com/sieblyio/gateio-api) |
| KuCoin | `KUCOIN_API_KEY`, `KUCOIN_API_SECRET`, `KUCOIN_API_PASSPHRASE` | [npm](https://www.npmjs.com/package/kucoin-api) · [GitHub](https://github.com/sieblyio/kucoin-api) |
| Coinbase | `COINBASE_API_KEY`, `COINBASE_API_SECRET` (CDP key name and private key) | [npm](https://www.npmjs.com/package/coinbase-api) · [GitHub](https://github.com/sieblyio/coinbase-api) |
| Kraken | Spot uses `KRAKEN_API_KEY`, `KRAKEN_API_SECRET`. Perps use `KRAKEN_FUTURES_API_KEY`, `KRAKEN_FUTURES_API_SECRET`. | [npm](https://www.npmjs.com/package/@siebly/kraken-api) · [GitHub](https://github.com/sieblyio/kraken-api) |
| HTX | `HTX_API_KEY`, `HTX_API_SECRET`, plus `HTX_SPOT_ACCOUNT_ID` for spot. Perps use V5 cross margin in one-way mode. | [npm](https://www.npmjs.com/package/@siebly/htx-api) · [GitHub](https://github.com/sieblyio/htx-api) |
| Hyperliquid | `HYPERLIQUID_PRIVATE_KEY`, `HYPERLIQUID_ACCOUNT_ADDRESS` | [npm](https://www.npmjs.com/package/@siebly/hyperliquid-api) · [GitHub](https://github.com/sieblyio/hyperliquid-api) |

## Development

```sh
npm ci
npm run typecheck
npm run build
npm test
npm run verify:package
```

Offline tests block outbound connections. Package verification installs both a packed tarball and the current local Git commit in temporary consumers, then exercises the installed CLI and ESM exports. It requires a populated, writable npm cache including development dependencies and registry metadata. Select an alternate cache with `npm_config_cache`.

`npm run test:live` is a separate opt-in public market check. It fetches a book and instrument rules and plans a keyless dry-run on each of the twelve markets.

MIT licensed. The venue normalizers and SDK integration patterns draw on the same owner’s MIT-licensed [bracket-order-manager](https://github.com/LostInSpacexoxo/bracket-order-manager) and [order-rounding-helper](https://github.com/LostInSpacexoxo/order-rounding-helper).
