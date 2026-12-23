import test from 'node:test';
import assert from 'node:assert/strict';
import { RestClient as Gate } from 'gateio-api';
import { SpotClient as KS, FuturesClient as KF } from 'kucoin-api';
import { CBAdvancedTradeClient as CS, CBAdvancedTradeGlobalClient as CF } from 'coinbase-api';
import { SpotClient as RS, DerivativesClient as RF } from '@siebly/kraken-api';
import { SpotClient as HS, FuturesClient as HF } from '@siebly/htx-api';
import { RestClient as HL } from '@siebly/hyperliquid-api';
import { fetchMarketContext } from '../dist/index.js';
import { fixtures } from '../dist/fixtures.js';
const bid = '49999.00000000000001',
  ask = '50000.99999999999999';
const row = (x) => x,
  data = (x) => ({ data: x }),
  result = (x) => ({ result: x });
const cases = [
  [
    'gateio',
    'spot',
    'BTC/USDT',
    Gate,
    'getSpotCurrencyPair',
    row,
    'getSpotTicker',
    [{ highest_bid: bid, lowest_ask: ask }],
  ],
  [
    'gateio',
    'perp',
    'BTC/USDT',
    Gate,
    'getFuturesContract',
    row,
    'getFuturesOrderBook',
    { bids: [{ p: bid }], asks: [{ p: ask }] },
  ],
  ['kucoin', 'spot', 'BTC/USDT', KS, 'getSymbol', data, 'getTicker', data({ bestBid: bid, bestAsk: ask })],
  [
    'kucoin',
    'perp',
    'BTC/USDT',
    KF,
    'getSymbols',
    data,
    'getTicker',
    data({ bestBidPrice: bid, bestAskPrice: ask }),
  ],
  [
    'coinbase',
    'spot',
    'BTC/USD',
    CS,
    'getPublicProduct',
    row,
    'getPublicProductBook',
    { pricebook: { bids: [{ price: bid }], asks: [{ price: ask }] } },
  ],
  [
    'coinbase',
    'perp',
    'BTC-PERP',
    CF,
    'getInstruments',
    row,
    'getTicker',
    { best_bid_price: bid, best_ask_price: ask },
  ],
  [
    'kraken',
    'spot',
    'BTC/USD',
    RS,
    'getAssetPairs',
    result,
    'getTicker',
    result({ XXBTZUSD: { b: [bid], a: [ask] } }),
  ],
  [
    'kraken',
    'perp',
    'BTC/USD',
    RF,
    'getInstruments',
    (x) => ({ instruments: x }),
    'getTicker',
    { ticker: { bid, ask } },
  ],
  [
    'htx',
    'spot',
    'BTC/USDT',
    HS,
    'getMarketSymbolsSettings',
    data,
    'getTicker',
    { tick: { bid: [bid], ask: [ask] } },
  ],
  [
    'htx',
    'perp',
    'BTC/USDT',
    HF,
    'getLinearSwapContractInfo',
    data,
    'getLinearSwapTicker',
    { tick: { bid: [bid], ask: [ask] } },
  ],
  [
    'hyperliquid',
    'spot',
    'UBTC/USDC',
    HL,
    'getSpotMetadata',
    row,
    'getOrderBook',
    { levels: [[{ px: bid }], [{ px: ask }]] },
  ],
  [
    'hyperliquid',
    'perp',
    'BTC/USDC',
    HL,
    'getPerpMetadata',
    row,
    'getOrderBook',
    { levels: [[{ px: bid }], [{ px: ask }]] },
  ],
];
for (const [exchange, market, symbol, Client, meta, wrap, book, prices] of cases) {
  test(exchange + ' ' + market + ' keyless SDK market reads', async (t) => {
    t.mock.method(Client.prototype, meta, () => wrap(fixtures[exchange][market]));
    t.mock.method(Client.prototype, book, () => prices);
    const ctx = await fetchMarketContext({ exchange, market, symbol });
    assert.equal(ctx.midpoint, '50000');
    assert.equal(ctx.bid, bid);
    assert.equal(ctx.ask, ask);
    t.mock.method(Client.prototype, book, () => {
      throw Error('private-error-body-marker');
    });
    await assert.rejects(
      fetchMarketContext({ exchange, market, symbol }),
      (e) => !String(e).includes('marker'),
    );
  });
}

