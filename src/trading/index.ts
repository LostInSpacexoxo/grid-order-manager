import { env, prefix } from '../auth.js';
import type { VenueContext } from '../types.js';
import type { Gateway } from './order.js';

export async function connect(p: VenueContext): Promise<Gateway> {

  if (p.exchange === 'hyperliquid')
    return (await import('./hyperliquid.js')).hyperliquid(
      p,
      env('HYPERLIQUID_PRIVATE_KEY'),
      env('HYPERLIQUID_ACCOUNT_ADDRESS'),
    );
  const key = prefix(p.exchange, p.market);
  const auth = { apiKey: env(key + '_API_KEY'), apiSecret: env(key + '_API_SECRET') };
  switch (p.exchange) {
    case 'gateio':
      return (await import('./gate.js')).gate(p, auth);
    case 'kucoin':
      return (await import('./kucoin.js')).kucoin(p, {
        ...auth,
        apiPassphrase: env('KUCOIN_API_PASSPHRASE'),
      });
    case 'coinbase':
      return (await import('./coinbase.js')).coinbase(p, auth);
    case 'kraken':
      return (await import('./kraken.js')).kraken(p, auth);
    case 'htx':
      return (await import('./htx.js')).htx(p, auth);
  }
}
