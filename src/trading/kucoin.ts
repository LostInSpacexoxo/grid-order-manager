import { SpotClient, FuturesClient } from 'kucoin-api';
import { D } from '../decimal.js';
import { network } from '../network.js';
import type { VenueContext } from '../types.js';
import { check, numeric, observe, orderId, requireMatch, type Gateway } from './order.js';

export function kucoin(
  p: VenueContext,
  auth: { apiKey: string; apiSecret: string; apiPassphrase: string },
): Gateway {
  const symbol = p.instrument;
  if (p.market === 'spot') {
    const c = new SpotClient(auth, network);
    return {
      async place(o) {
        const { data } = await c.submitHFOrder({
          symbol,
          clientOid: o.clientId,
          side: o.side,
          price: o.price,
          size: o.quantity,
          type: 'limit',
          postOnly: true,
          timeInForce: 'GTC',
        });
        return orderId(data.orderId);
      },
      async inspect(o) {
        const { data: r } = await c.getHFOrderDetailsByClientOid({ symbol, clientOid: o.clientId });
        requireMatch(r.symbol === symbol);
        const full = new D(r.dealSize).eq(o.quantity);
        return observe(
          check(o, r.id, r.clientOid),
          r.active ? 'open' : full ? 'filled' : 'done',
          ['open'],
          ['filled'],
          ['done'],
          new D(r.dealSize).gt(0) ? new D(r.dealFunds).div(r.dealSize).toSD(48).toFixed() : undefined,
          r.dealSize,
        );
      },
      cancel: (_, r) => c.cancelHFOrder({ symbol, orderId: r.id }),
    };
  }
  const c = new FuturesClient(auth, network);
  return {
    async place(o) {
      const { data } = await c.submitOrder({
        symbol,
        clientOid: o.clientId,
        side: o.side,
        size: numeric(o.quantity),
        price: o.price,
        leverage: 1,
        type: 'limit',
        postOnly: true,
        timeInForce: 'GTC',
      });
      return orderId(data.orderId);
    },
    async inspect(o) {
      const { data: r } = await c.getOrderByClientOrderId({ clientOid: o.clientId });
      requireMatch(r.symbol === symbol);
      return observe(
        check(o, r.id, r.clientOid),
        new D(r.dealSize).eq(o.quantity) ? 'filled' : r.status,
        ['open'],
        ['filled'],
        ['done'],
        r.avgDealPrice,
        r.dealSize,
      );
    },
    cancel: (_, r) => c.cancelOrderById({ orderId: r.id }),
  };
}
