import { createHash } from 'node:crypto';
import { exchanges, type Exchange, type Market } from './types.js';

export function rejectTrace() {
  if (
    ['GATETRACE', 'KUCOINTRACE', 'CBTRACE', 'KRAKENTRACE', 'HTXTRACE', 'NODE_DEBUG'].some(
      (k) => process.env[k],
    )
  )
    throw new Error('Disable SDK and Node network tracing before using exchange clients');
}

export function env(name: string) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error('Missing environment variable ' + name);
  return value;
}

export function prefix(exchange: Exchange, market: Market) {
  return exchange === 'kraken' && market === 'perp' ? 'KRAKEN_FUTURES' : exchange.toUpperCase();
}

export function account(exchange: Exchange, market: Market) {
  if (!exchanges.includes(exchange) || !['spot', 'perp'].includes(market))
    throw new Error('Invalid venue or market');
  rejectTrace();
  const key = prefix(exchange, market);
  let identity: string;
  if (exchange === 'hyperliquid') {
    env('HYPERLIQUID_PRIVATE_KEY');
    identity = env('HYPERLIQUID_ACCOUNT_ADDRESS').toLowerCase();
  } else {
    identity = env(key + '_API_KEY');
    env(key + '_API_SECRET');
    if (exchange === 'htx' && market === 'spot') identity += '/' + env('HTX_SPOT_ACCOUNT_ID');
    if (exchange === 'kucoin') env('KUCOIN_API_PASSPHRASE');
  }
  return createHash('sha256')
    .update(JSON.stringify([exchange, market, identity]))
    .digest('hex');
}
