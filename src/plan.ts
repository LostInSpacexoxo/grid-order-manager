import type { Decimal } from 'decimal.js';
import { D, decimal } from './decimal.js';
import { fetchMarketContext } from './context.js';
import type { GridInput, Level, VenueContext } from './types.js';

function positive(value: unknown, name: string) {
  const n = decimal(value, name);
  if (!n.isPositive() || n.isZero()) throw new Error(name + ' must be positive');
  return n;
}
export function integer(value: number, name: string, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid ' + name);
  return value;
}

function snap(price: Decimal, ctx: VenueContext, up: boolean) {
  const rounding = up ? D.ROUND_CEIL : D.ROUND_FLOOR;
  if (ctx.priceTick) return price.toNearest(ctx.priceTick, rounding);
  return price.toDP(Math.max(0, Math.min(ctx.priceDecimals, 4 - price.e)), rounding);
}

export async function planGrid(request: GridInput) {
  const input = { ...request };
  const lower = positive(input.lowerPrice, 'lowerPrice'),
    upper = positive(input.upperPrice, 'upperPrice');
  if (upper.lte(lower)) throw new Error('upperPrice must exceed lowerPrice');
  const grids = integer(input.grids, 'grids', 2, 50);
  const mode = input.mode ?? 'arithmetic';
  if (!['arithmetic', 'geometric'].includes(mode)) throw new Error('Invalid grid mode');
  if ((input.quotePerGrid === undefined) === (input.totalQuote === undefined))
    throw new Error('Specify exactly one of quotePerGrid and totalQuote');
  const capital = positive(input.quotePerGrid ?? input.totalQuote, 'allocation');
  const divisor = input.totalQuote === undefined ? 1 : grids;
  const orderCap = positive(input.maxOrderNotional ?? '100', 'maxOrderNotional');
  const totalCap = positive(input.maxTotalNotional ?? '500', 'maxTotalNotional');
  const maxOpenOrders = integer(input.maxOpenOrders ?? 10, 'maxOpenOrders', 1);
  const fee = decimal(input.makerFeeBps ?? '10', 'makerFeeBps');
  const buffer = decimal(input.midBufferBps ?? '5', 'midBufferBps');
  if (fee.lt(0) || fee.gte(10000) || buffer.lt(0) || buffer.gte(10000))
    throw new Error('Invalid basis points');
  const ctx = await fetchMarketContext(input);
  const mid = new D(ctx.midpoint),
    band = mid.times(buffer).div(10000);
  const levels: Level[] = [];
  const seen = new Set<string>();
  let total = new D(0),
    buys = new D(0),
    sells = new D(0),
    open = 0,
    capBlocked = false;
  const intervals = grids - 1;
  // Geometric powers are irrational in general. Compute at high decimal precision,
  // then remove numerical root noise well below the supported tick precision.
  const ratio = mode === 'geometric' ? upper.div(lower).pow(new D(1).div(intervals)) : null;
  for (let index = 0; index < grids; index++) {
    const raw =
      index === intervals
        ? upper
        : ratio
          ? lower.times(ratio.pow(index)).toSD(150)
          : upper.minus(lower).times(index).div(intervals).plus(lower);
    const side = raw.lt(mid) ? 'buy' : 'sell';
    const price = snap(raw, ctx, side === 'sell');
    const lotCost = price.times(ctx.contractSize).times(ctx.qtyStep).times(divisor);
    const qty = lotCost.isZero() ? new D(0) : capital.divToInt(lotCost).times(ctx.qtyStep);
    const cost = price.times(qty).times(ctx.contractSize);
    const level: Level = {
      index,
      price: price.toFixed(),
      side,
      quantity: qty.toFixed(),
      notional: cost.toFixed(),
    };
    if (seen.has(level.price)) level.skip = 'duplicate_tick';
    else if (raw.gte(mid.minus(band)) && raw.lte(mid.plus(band))) level.skip = 'near_mid';
    else if (qty.isZero() || qty.lt(ctx.minQty ?? 0) || cost.lt(ctx.minNotional ?? 0))
      level.skip = 'below_venue_min';
    else if (
      cost.gt(orderCap) ||
      total.plus(cost).gt(totalCap) ||
      open >= maxOpenOrders ||
      (ctx.maxQty !== null && qty.gt(ctx.maxQty))
    ) {
      capBlocked = true;
      level.skip = 'cap_blocked';
    } else {
      total = total.plus(cost);
      if (side === 'buy') buys = buys.plus(cost);
      else sells = sells.plus(qty);
      open++;
    }
    seen.add(level.price);
    levels.push(level);
  }
  const spreads = levels.slice(1).map((next, i) => {
    const start = new D(levels[i].price);
    const gross = start.isZero() ? null : new D(next.price).minus(start).div(start).times(100);
    const quantity = new D(levels[i].quantity).times(ctx.contractSize);
    const grossQuote = new D(next.price).minus(start).times(quantity);
    const fees = new D(next.price).plus(start).times(quantity).times(fee).div(10000);
    return {
      grossQuote: grossQuote.toFixed(),
      netQuote: grossQuote.minus(fees).toFixed(),
      from: i,
      to: i + 1,
      grossPercent: gross?.toDP(12).toFixed() ?? null,
      netPercent: gross?.minus(fee.times(2).div(100)).toDP(12).toFixed() ?? null,
    };
  });
  return {
    ...ctx,
    mode,
    fixture: input.fixture === true,
    levels,
    spreads,
    makerFeeBps: fee.toFixed(),
    midBufferBps: buffer.toFixed(),
    requiredQuote: buys.toFixed(),
    requiredSellQuantity: sells.toFixed(),
    totalPlannedNotional: total.toFixed(),
    maxOrderNotional: orderCap.toFixed(),
    maxTotalNotional: totalCap.toFixed(),
    maxOpenOrders,
    capBlocked,
  };
}
export type GridPlan = Awaited<ReturnType<typeof planGrid>>;
