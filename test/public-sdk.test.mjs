import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { fetchMarketContext } from '../dist/index.js';
import { fixtures } from '../dist/fixtures.js';

const markets = [
  ['gateio', 'spot', 'BTC/USDT', '/spot/currency_pairs/BTC_USDT', '/spot/tickers'],
  ['gateio', 'perp', 'BTC/USDT', '/futures/usdt/contracts/BTC_USDT', '/futures/usdt/order_book'],
  ['kucoin', 'spot', 'BTC/USDT', '/api/v2/symbols/BTC-USDT', '/api/v1/market/orderbook/level1'],
  ['kucoin', 'perp', 'BTC/USDT', '/api/v1/contracts/active', '/api/v1/ticker'],
  ['coinbase', 'spot', 'BTC/USD', '/market/products/BTC-USD', '/market/product_book'],
  ['coinbase', 'perp', 'BTC/USDC', '/api/v2', '/api/v2'],
  ['kraken', 'spot', 'BTC/USD', '/0/public/AssetPairs', '/0/public/Ticker'],
  ['kraken', 'perp', 'BTC/USD', '/instruments', '/tickers/PF_XBTUSD'],
  ['htx', 'spot', 'BTC/USDT', '/v1/settings/common/market-symbols', '/market/detail/merged'],
  [
    'htx',
    'perp',
    'BTC/USDT',
    '/linear-swap-api/v1/swap_contract_info',
    '/linear-swap-ex/market/detail/merged',
  ],
  ['hyperliquid', 'spot', 'UBTC/USDC', '/info', '/info'],
  ['hyperliquid', 'perp', 'BTC/USDC', '/info', '/info'],
];

function responses(exchange, market) {
  const bid = '29999.900000000000000001',
    ask = '30000.099999999999999999';
  const raw = fixtures[exchange][market],
    spot = market === 'spot';
  switch (exchange) {
    case 'gateio':
      return [
        raw,
        spot ? [{ highest_bid: bid, lowest_ask: ask }] : { bids: [{ p: bid }], asks: [{ p: ask }] },
      ];
    case 'kucoin':
      return [raw, spot ? { bestBid: bid, bestAsk: ask } : { bestBidPrice: bid, bestAskPrice: ask }].map(
        (data) => ({ code: '200000', data }),
      );
    case 'coinbase':
      return spot
        ? [raw, { pricebook: { bids: [{ price: bid }], asks: [{ price: ask }] } }]
        : [raw, { best_bid_price: bid, best_ask_price: ask }].map((result) => ({ jsonrpc: '2.0', result }));
    case 'kraken':
      return spot
        ? [raw, { XXBTZUSD: { b: [bid], a: [ask] } }].map((result) => ({ error: [], result }))
        : [
            { result: 'success', instruments: raw },
            { result: 'success', ticker: { bid, ask } },
          ];
    case 'htx':
      return [
        { status: 'ok', data: raw },
        { status: 'ok', tick: { bid: [bid, 1], ask: [ask, 1] } },
      ];
    case 'hyperliquid':
      return [
        raw,
        [fixtures.hyperliquid.perp],
        fixtures.hyperliquid.spot,
        [],
        { levels: [[{ px: bid }], [{ px: ask }]] },
      ];
  }
}

for (const [exchange, market, symbol, ...paths] of markets) {
  test(`${exchange} ${market} keyless SDK transport preserves wire precision`, async (t) => {
    const queue = responses(exchange, market);
    const requests = [];
    const previous = axios.defaults.adapter;
    axios.defaults.adapter = async (config) => {
      requests.push(config);
      const data = JSON.stringify(queue.shift()).replace(
        /"(29999\.900000000000000001|30000\.099999999999999999)"/g,
        '$1',
      );
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    };
    t.after(() => {
      axios.defaults.adapter = previous;
    });
    const ctx = await fetchMarketContext({ exchange, market, symbol });
    assert.equal(ctx.midpoint, '30000');
    assert.equal(ctx.bid, '29999.900000000000000001');
    assert.equal(requests.length, exchange === 'hyperliquid' ? 5 : 2);
    for (const [i, r] of requests.entries()) {
      assert(r.url.split('?')[0].endsWith(paths[Math.min(i, 1)]), r.url);
      assert(!r.headers.has('Authorization'));
    }
    if (exchange === 'hyperliquid') assert.equal(JSON.parse(requests.at(-1).data).coin, ctx.instrument);
    if (exchange === 'coinbase' && market === 'perp')
      assert.equal(JSON.parse(requests[1].data).method, 'public/ticker');
  });
}
