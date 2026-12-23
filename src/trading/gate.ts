import { RestClient } from 'gateio-api';
import { gateNetwork } from '../network.js';
import { D } from '../decimal.js';
import type { VenueContext } from '../types.js';
import { check, numeric, observe, orderId, requireMatch, type Gateway } from './order.js';

export function gate(p: VenueContext, auth: { apiKey: string; apiSecret: string }): Gateway {
  const c = new RestClient(auth, gateNetwork);
  const contract = p.instrument,
    settle = 'usdt';
  if (p.market === 'spot')
    return {
      async place(o) {
        return orderId(
          (
            await c.submitSpotOrder({
              currency_pair: contract,
              text: o.clientId,
              side: o.side,
              price: o.price,
              amount: o.quantity,
              type: 'limit',
              time_in_force: 'poc',
              account: 'spot',
            })
          ).id,
        );
      },
      async inspect(o) {
        const r = await c.getSpotOrder({ currency_pair: contract, order_id: o.id ?? o.clientId });
        requireMatch(r.currency_pair === contract);
        const full = r.status === 'closed' && new D(r.left ?? '-1').isZero();
        return observe(
          check(o, r.id, r.text),
          full ? 'filled' : r.finish_as || r.status || '',
          ['open'],
          ['filled'],
          ['cancelled', 'canceled', 'poc', 'stp', 'closed'],
          r.avg_deal_price ?? r.price,
          r.left == null ? undefined : new D(r.amount).minus(r.left).toFixed(),
        );
      },
      cancel: (_, r) => c.cancelSpotOrder({ currency_pair: contract, order_id: r.id }),
    };
  return {
    async place(o) {
      const size = numeric((o.side === 'sell' ? '-' : '') + o.quantity);
      return orderId(
        (await c.submitFuturesOrder({ settle, contract, text: o.clientId, price: o.price, size, tif: 'poc' }))
          .id,
      );
    },
    async inspect(o) {
      const r = await c.getFuturesOrder({ settle, order_id: o.id ?? o.clientId });
      requireMatch(r.contract === contract);
      return observe(
        check(o, r.id, r.text),
        r.finish_as || r.status || '',
        ['open'],
        ['filled'],
        [
          'cancelled',
          'poc',
          'ioc',
          'stp',
          'reduce_only',
          'position_closed',
          'liquidated',
          'auto_deleveraged',
        ],
        r.fill_price,
        r.left == null ? undefined : new D(r.size).abs().minus(new D(r.left).abs()).toFixed(),
      );
    },
    cancel: (_, r) => c.cancelFuturesOrder({ settle, order_id: r.id }),
  };
}
