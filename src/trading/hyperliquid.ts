import { RestClient } from '@siebly/hyperliquid-api';
import { D } from '../decimal.js';
import { network } from '../network.js';
import type { VenueContext } from '../types.js';
import { check, observe, orderId, requireMatch, type Gateway } from './order.js';

export function hyperliquid(p: VenueContext, privateKey: string, user: string): Gateway {
  const asset = p.instrument;
  const c = new RestClient(
    { privateKey, accountAddress: user },
    {
      ...network,
      transformRequest: [
        (body: { action?: { type: string } }, headers) => {
          requireMatch(!body.action || ['order', 'cancelByCloid'].includes(body.action.type));
          headers.setContentType('application/json');
          return JSON.stringify(body);
        },
      ],
    },
  );
  return {
    async place(o) {
      const r = await c.submitOrder({
        orders: [
          {
            a: asset,
            b: o.side === 'buy',
            p: o.price,
            s: o.quantity,
            r: false,
            c: o.clientId,
            t: { limit: { tif: 'Alo' } },
          },
        ],
      });
      requireMatch(r.status === 'ok');
      const s = r.response.data.statuses[0];
      requireMatch(typeof s === 'object' && ('resting' in s || 'filled' in s));
      return orderId('resting' in s ? s.resting.oid : s.filled.oid);
    },
    async inspect(o) {
      const r = await c.getOrderStatus({ user, oid: o.clientId });
      requireMatch(r.status === 'order' && r.order.order.coin === asset);
      const detail = r.order.order,
        state = r.order.status;
      return observe(
        check(o, detail.oid, detail.cloid),
        state,
        ['open'],
        ['filled'],
        /cancel|reject/i.test(state) ? [state] : [],
        detail.limitPx,
        state === 'filled' ? detail.origSz : new D(detail.origSz).minus(detail.sz).toFixed(),
      );
    },
    cancel: (o) => c.cancelOrdersByClientOrderId({ cancels: [{ asset, cloid: o.clientId }] }),
  };
}
