import { CBAdvancedTradeClient, CBAdvancedTradeGlobalClient } from 'coinbase-api';
import { D } from '../decimal.js';
import { network } from '../network.js';
import type { VenueContext } from '../types.js';
import { check, numeric, observe, orderId, requireMatch, type Gateway } from './order.js';

export function coinbase(p: VenueContext, auth: { apiKey: string; apiSecret: string }): Gateway {
  const product_id = p.instrument;
  if (p.market === 'spot') {
    const c = new CBAdvancedTradeClient(auth, network);
    async function find(tag: string) {
      let cursor: string | undefined;
      do {
        const page = await c.getOrders({ product_ids: [product_id], limit: 100, cursor });
        const found = page.orders.find((r) => r.client_order_id === tag && r.product_id === product_id);
        if (found) return found;
        cursor = page.has_next && cursor !== page.cursor ? page.cursor : undefined;
      } while (cursor);
      throw new Error('Unconfirmed Coinbase order');
    }
    return {
      async place(o) {
        const r = await c.submitOrder({
          product_id,
          client_order_id: o.clientId,
          side: o.side === 'buy' ? 'BUY' : 'SELL',
          order_configuration: {
            limit_limit_gtc: { base_size: o.quantity, limit_price: o.price, post_only: true },
          },
        });
        requireMatch(r.success);
        return orderId(r.success_response?.order_id);
      },
      async inspect(o) {
        const r = o.id ? (await c.getOrder({ order_id: o.id })).order : await find(o.clientId);
        requireMatch(r.product_id === product_id);
        return observe(
          check(o, r.order_id, r.client_order_id),
          r.status,
          ['OPEN', 'PENDING', 'QUEUED', 'CANCEL_QUEUED'],
          ['FILLED'],
          ['CANCELLED', 'CANCELED', 'EXPIRED', 'FAILED'],
          r.average_filled_price,
          r.filled_size,
        );
      },
      cancel: (_, r) => c.cancelOrders({ order_ids: [r.id] }),
    };
  }
  const c = new CBAdvancedTradeGlobalClient(auth, network);
  return {
    async place(o) {
      const params = {
        instrument_name: product_id,
        label: o.clientId,
        contracts: numeric(o.quantity),
        price: numeric(o.price),
        type: 'limit' as const,
        post_only: true,
        reject_post_only: true,
      };
      const { order } = o.side === 'buy' ? await c.submitBuy(params) : await c.submitSell(params);
      return check(o, order.order_id, order.label);
    },
    async inspect(o) {
      const rows = o.id
        ? [await c.getOrderState({ order_id: o.id })]
        : await c.getOrderStateByLabel({ currency: p.quote, label: o.clientId });
      const matches = rows.filter((r) => r.instrument_name === product_id && r.label === o.clientId);
      requireMatch(matches.length === 1);
      const r = matches[0];
      return observe(
        check(o, r.order_id, r.label),
        r.order_state,
        ['open'],
        ['filled'],
        ['cancelled', 'rejected'],
        r.average_price,
        r.filled_amount == null ? undefined : new D(r.filled_amount).div(p.contractSize).toFixed(),
      );
    },
    cancel: (_, r) => c.cancelOrder({ order_id: r.id }),
  };
}
