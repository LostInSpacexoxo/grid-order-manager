import { Decimal } from 'decimal.js';
import { fetchMarketContext, executeGrid } from '../dist/index.js';

const symbols = {
  gateio: ['BTC/USDT', 'BTC/USDT'],
  kucoin: ['BTC/USDT', 'BTC/USDT'],
  coinbase: ['BTC/USD', 'BTC-PERP'],
  kraken: ['BTC/USD', 'BTC/USD'],
  htx: ['BTC/USDT', 'BTC/USDT'],
  hyperliquid: ['UBTC/USDC', 'BTC/USDC'],
};
for (const [exchange, pair] of Object.entries(symbols)) {
  for (const [i, market] of ['spot', 'perp'].entries()) {
    const lookup = { exchange, market, symbol: pair[i] };
    try {
      const ctx = await fetchMarketContext(lookup);
      const mid = new Decimal(ctx.midpoint);
      const preview = await executeGrid({
        ...lookup,
        lowerPrice: mid.times('0.96').toFixed(),
        upperPrice: mid.times('1.04').toFixed(),
        grids: 5,
        quotePerGrid: '2000',
        maxOrderNotional: '2000',
        maxTotalNotional: '10000',
      });
      if (preview.state !== 'dry_run' || !preview.plan.levels.some((l) => !l.skip))
        throw new Error('No eligible levels');
      console.log(
        JSON.stringify({
          exchange,
          market,
          instrument: ctx.instrument,
          midpoint: ctx.midpoint,
          tick: ctx.priceTick,
          lot: ctx.qtyStep,
          contract: ctx.contractSize,
          state: preview.state,
          notional: preview.plan.totalPlannedNotional,
        }),
      );
    } catch (e) {
      console.error(exchange, market, e.message);
      process.exitCode = 1;
    }
  }
}
