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

import { planGrid } from '../dist/index.js';
import { clientId } from '../dist/trading/order.js';
import { gate } from '../dist/trading/gate.js';
import { kucoin } from '../dist/trading/kucoin.js';
import { coinbase } from '../dist/trading/coinbase.js';
import { kraken } from '../dist/trading/kraken.js';
import { htx } from '../dist/trading/htx.js';
import { hyperliquid } from '../dist/trading/hyperliquid.js';

const submissions = [
  [
    gate,
    'submitSpotOrder',
    (a) => [a.currency_pair, a.amount, a.price, a.text, a.side, a.time_in_force],
    'poc',
    () => ({ id: '123' }),
  ],
  [
    gate,
    'submitFuturesOrder',
    (a) => [a.contract, String(a.size).replace('-', ''), a.price, a.text, a.size < 0 ? 'sell' : 'buy', a.tif],
    'poc',
    () => ({ id: 123 }),
  ],
  [
    kucoin,
    'submitHFOrder',
    (a) => [a.symbol, a.size, a.price, a.clientOid, a.side, a.postOnly],
    true,
    () => data({ orderId: '123' }),
  ],
  [
    kucoin,
    'submitOrder',
    (a) => [a.symbol, String(a.size), a.price, a.clientOid, a.side, a.postOnly],
    true,
    () => data({ orderId: '123' }),
  ],
  [
    coinbase,
    'submitOrder',
    (a) => {
      const l = a.order_configuration.limit_limit_gtc;
      return [a.product_id, l.base_size, l.limit_price, a.client_order_id, a.side.toLowerCase(), l.post_only];
    },
    true,
    () => ({ success: true, success_response: { order_id: '123' } }),
  ],
  [
    coinbase,
    'submitSell',
    (a) => [
      a.instrument_name,
      String(a.contracts),
      String(a.price),
      a.label,
      'sell',
      a.post_only && a.reject_post_only,
    ],
    true,
    (a) => ({ order: { order_id: '123', label: a.label } }),
  ],
  [
    kraken,
    'submitOrder',
    (a) => [a.pair, a.volume, a.price, a.cl_ord_id, a.type, a.oflags],
    'post',
    () => result({ txid: ['123'] }),
  ],
  [
    kraken,
    'submitOrder',
    (a) => [a.symbol, String(a.size), String(a.limitPrice), a.cliOrdId, a.side, a.orderType],
    'post',
    () => ({ sendStatus: { status: 'placed', order_id: '123' } }),
  ],
  [
    htx,
    'submitOrder',
    (a) => [a.symbol, a.amount, a.price, a['client-order-id'], a.type.split('-')[0], a.type],
    'sell-limit-maker',
    () => data('123'),
  ],
  [
    htx,
    'submitMultiAssetOrder',
    (a) => [a.contract_code, a.volume, a.price, a.client_order_id, a.side, a.type],
    'post_only',
    () => data({ order_id: '123' }),
  ],
  ...Array.from({ length: 2 }, () => [
    hyperliquid,
    'submitOrder',
    (a) => {
      const [r] = a.orders;
      return [r.a, r.s, r.p, r.c, r.b ? 'buy' : 'sell', r.t.limit.tif];
    },
    'Alo',
    () => ({ status: 'ok', response: { data: { statuses: [{ resting: { oid: 123 } }] } } }),
  ]),
];
const rounded = [
  ['BTC_USDT', '1', '52000.1', '0.00192'],
  ['BTC_USDT', '0.0001', '52000.1', '19'],
  ['BTC-USDT', '1', '52000.01', '0.00192307'],
  ['XBTUSDTM', '0.001', '52000.1', '1'],
  ['BTC-USD', '1', '52000.01', '0.00192307'],
  ['BTC_USDC-PERPETUAL', '0.0001', '52000.1', '19'],
  ['XBTUSD', '1', '52000.1', '0.00192307'],
  ['PF_XBTUSD', '1', '52000.5', '0.0019'],
  ['btcusdt', '1', '52000.01', '0.001923'],
  ['BTC-USDT', '0.001', '52000.1', '1'],
  ['@142', '1', '52001', '0.00192'],
  ['BTC', '1', '52001', '0.00192'],
];
for (const [i, [exchange, market, symbol, Client]] of cases.entries()) {
  test(exchange + ' ' + market + ' rounds and submits native maker order', async (t) => {
    const p = await planGrid({
      exchange,
      market,
      symbol,
      fixture: true,
      lowerPrice: '48000.00123',
      upperPrice: '52000.00123',
      grids: 2,
      quotePerGrid: '100',
    });
    const level = p.levels[1];
    assert.equal(level.skip, undefined);
    assert.deepEqual([p.instrument, p.contractSize, level.price, level.quantity], rounded[i]);
    const [factory, method, extract, post, ack] = submissions[i];
    const tag = clientId(exchange, market);
    t.mock.method(Client.prototype, method, (a) => {
      assert.deepEqual(extract(a), [p.instrument, level.quantity, level.price, tag, 'sell', post]);
      return ack(a);
    });
    const gateway = factory === hyperliquid ? factory(p, undefined, undefined) : factory(p, {}, '123');
    assert.equal(await gateway.place({ ...level, clientId: tag }), '123');
  });
}
