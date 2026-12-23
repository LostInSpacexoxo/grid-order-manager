import { account, env, prefix } from '../auth.js';
import type { VenueContext } from '../types.js';
import type { Gateway } from './order.js';

export async function connect(p: VenueContext, fingerprint: string | null): Promise<Gateway> {
  if (account(p.exchange, p.market) !== fingerprint) throw new Error('Journal account differs');
  if (p.exchange === 'hyperliquid') {
    const secret = env('HYPERLIQUID_PRIVATE_KEY');
    const address = env('HYPERLIQUID_ACCOUNT_ADDRESS');
    return (await import('./hyperliquid.js')).hyperliquid(p, secret, address);
  }
  const key = prefix(p.exchange, p.market);
  const auth = { apiKey: env(key + '_API_KEY'), apiSecret: env(key + '_API_SECRET') };
  switch (p.exchange) {
    case 'gateio':
      return (await import('./gate.js')).gate(p, auth);
    case 'kucoin': {
      const keys = { ...auth, apiPassphrase: env('KUCOIN_API_PASSPHRASE') };
      return (await import('./kucoin.js')).kucoin(p, keys);
    }
    case 'coinbase':
      return (await import('./coinbase.js')).coinbase(p, auth);
    case 'kraken':
      return (await import('./kraken.js')).kraken(p, auth);
    case 'htx': {
      const spotAccount = p.market === 'spot' ? env('HTX_SPOT_ACCOUNT_ID') : undefined;
      return (await import('./htx.js')).htx(p, auth, spotAccount);
    }
  }
}
