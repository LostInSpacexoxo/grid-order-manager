import { randomBytes } from 'node:crypto';
import { D, decimal } from '../decimal.js';
import type { Exchange, Market, Side } from '../types.js';

export interface Order {
  index: number;
  price: string;
  quantity: string;
  side: Side;
  clientId: string;
  id?: string;
}
export interface Observation {
  id: string;
  state: 'open' | 'filled' | 'canceled';
  fillPrice?: string;
  executed?: string;
}
export interface Gateway {
  place(order: Order): Promise<string>;
  inspect(order: Order): Promise<Observation>;
  cancel(order: Order, observed: Observation): Promise<unknown>;
}

export function clientId(exchange: Exchange, market: Market) {
  const nonce = randomBytes(16).toString('hex');
  if (exchange === 'hyperliquid') return '0x677264' + nonce.slice(0, 26);
  if (exchange === 'kraken') return 'grd-' + nonce.slice(0, 14);
  const prefix =
    exchange === 'gateio'
      ? 't-'
      : exchange === 'coinbase'
        ? 'cbnode'
        : exchange === 'htx' && market === 'spot'
          ? 'AA8568bd0c'
          : '';
  return prefix + 'grd-' + nonce.slice(0, 22);
}

export function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw new Error('Order identity or response could not be verified');
}

export function orderId(value: unknown) {
  requireMatch(
    (typeof value === 'string' || Number.isSafeInteger(value)) && /^[\w.:-]{1,128}$/.test(String(value)),
  );
  return String(value);
}

export function check(o: Order, id: unknown, tag: unknown) {
  const actual = orderId(id);
  requireMatch((!o.id || o.id === actual) && tag === o.clientId);
  return actual;
}

export function observe(
  id: string,
  state: string,
  open: string[],
  filled: string[],
  canceled: string[],
  price?: unknown,
  executed?: unknown,
): Observation {
  const phase = open.includes(state)
    ? 'open'
    : filled.includes(state)
      ? 'filled'
      : canceled.includes(state)
        ? 'canceled'
        : null;
  requireMatch(phase);
  const qty = executed == null ? undefined : decimal(String(executed), 'filled quantity');
  requireMatch(!qty || qty.gte(0));
  const result: Observation = { id, state: phase };
  if (qty) result.executed = qty.toFixed();
  if (phase === 'filled' || qty?.gt(0)) {
    const n = decimal(String(price), 'fill price');
    requireMatch(n.gt(0));
    result.fillPrice = n.toFixed();
  }
  return result;
}

// A few SDK request models require a JSON number. Check its wire representation.
export function numeric(s: string) {
  const v = Number(s);
  requireMatch(Number.isFinite(v) && new D(String(v)).eq(s));
  return v;
}
