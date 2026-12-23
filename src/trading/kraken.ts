import { SpotClient, DerivativesClient } from '@siebly/kraken-api';
import { network } from '../network.js';
import type { VenueContext } from '../types.js';
import { check, numeric, observe, orderId, requireMatch, type Gateway } from './order.js';

export function kraken(p: VenueContext, auth: { apiKey: string; apiSecret: string }): Gateway {
  const symbol = p.instrument;
  if (p.market === 'spot') {
    const c = new SpotClient(auth, network);
    return {
      async place(o) {
        const { result } = await c.submitOrder({
          pair: symbol,
          cl_ord_id: o.clientId,
          type: o.side,
          volume: o.quantity,
          ordertype: 'limit',
          price: o.price,
          oflags: 'post',
          timeinforce: 'GTC',
        });
        requireMatch(result.txid?.length === 1);
        return orderId(result.txid[0]);
      },
      async inspect(o) {
        let orders = o.id
          ? (await c.getOrders({ txid: o.id })).result
          : (await c.getOpenOrders()).result.open;
        if (!o.id && !Object.values(orders).some((r) => r.cl_ord_id === o.clientId))
          orders = (await c.getClosedOrders()).result.closed;
        const found = Object.entries(orders).find(([, r]) => r.cl_ord_id === o.clientId);
        requireMatch(found);
        const [id, r] = found;
        requireMatch(r.descr.pair === symbol);
        return observe(
          check(o, id, r.cl_ord_id),
          r.status,
          ['open', 'pending'],
          ['closed'],
          ['expired', 'canceled'],
          r.price,
          r.vol_exec,
        );
      },
      cancel: (_, r) => c.cancelOrder({ txid: r.id }),
    };
  }
  const c = new DerivativesClient(auth, network);
  return {
    async place(o) {
      const { sendStatus } = await c.submitOrder({
        symbol,
        side: o.side,
        cliOrdId: o.clientId,
        orderType: 'post',
        limitPrice: numeric(o.price),
        size: numeric(o.quantity),
      });
      requireMatch(['placed', 'filled', 'partiallyFilled'].includes(sendStatus.status));
      return orderId(sendStatus.order_id);
    },
    async inspect(o) {
      const { orders } = await c.getOrderStatus({ cliOrdIds: [o.clientId] });
      const r = orders.find(
        (r) => r.order.cliOrdId === o.clientId && r.order.symbol.toUpperCase() === symbol.toUpperCase(),
      );
      requireMatch(r);
      return observe(
        check(o, r.order.orderId, r.order.cliOrdId),
        r.status,
        ['ENTERED_BOOK'],
        ['FULLY_EXECUTED'],
        ['REJECTED', 'CANCELLED'],
        r.order.limitPrice,
        r.order.filled,
      );
    },
    cancel: (_, r) => c.cancelOrder({ order_id: r.id }),
  };
}
