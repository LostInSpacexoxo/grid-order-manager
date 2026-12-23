import { SpotClient, FuturesClient } from '@siebly/htx-api';
import { D } from '../decimal.js';
import { network } from '../network.js';
import { env } from '../auth.js';
import type { VenueContext } from '../types.js';
import { check, observe, orderId, requireMatch, type Gateway } from './order.js';

export function htx(p: VenueContext, auth: { apiKey: string; apiSecret: string }): Gateway {
  const contract_code = p.instrument;
  if (p.market === 'spot') {
    const c = new SpotClient(auth, network);
    const account = env('HTX_SPOT_ACCOUNT_ID');
    return {
      async place(o) {
        const { data } = await c.submitOrder({
          'account-id': account,
          'client-order-id': o.clientId,
          symbol: contract_code,
          type: `${o.side}-limit-maker`,
          price: o.price,
          amount: o.quantity,
        });
        return orderId(data);
      },
      async inspect(o) {
        const { data: r } = await c.getOrderByClientId({ clientOrderId: o.clientId });
        requireMatch(r.symbol === contract_code);
        const price = new D(r['field-amount']).gt(0)
          ? new D(r['field-cash-amount']).div(r['field-amount']).toSD(48).toFixed()
          : undefined;
        return observe(
          check(o, r.id, r['client-order-id']),
          r.state,
          ['pre-submitted', 'submitting', 'submitted', 'partial-filled', 'canceling'],
          ['filled'],
          ['partial-canceled', 'canceled'],
          price,
          r['field-amount'],
        );
      },
      cancel: (_, r) => c.cancelOrderById({ orderId: r.id }),
    };
  }
  const c = new FuturesClient(auth, network);
  return {
    async place(o) {
      const { data } = await c.submitMultiAssetOrder({
        contract_code,
        position_side: 'both',
        margin_mode: 'cross',
        type: 'post_only',
        side: o.side,
        volume: o.quantity,
        price: o.price,
        client_order_id: o.clientId,
      });
      return orderId(data.order_id);
    },
    async inspect(o) {
      const { data: r } = await c.getMultiAssetOrderInfo({ contract_code, client_order_id: o.clientId });
      requireMatch(r.contract_code === contract_code);
      return observe(
        check(o, r.order_id, r.client_order_id),
        String(r.state).toLowerCase(),
        ['1', '2', '3', '4', '11', 'submitted', 'partial_filled', 'new', 'partially_filled'],
        ['6', 'filled'],
        ['5', '7', 'canceled', 'cancelled', 'partial_canceled'],
        r.trade_avg_price,
        r.trade_volume,
      );
    },
    cancel: (_, r) => c.cancelMultiAssetOrder({ contract_code, order_id: r.id }),
  };
}
