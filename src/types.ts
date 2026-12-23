export const exchanges = ['gateio', 'kucoin', 'coinbase', 'kraken', 'htx', 'hyperliquid'] as const;
export type Exchange = (typeof exchanges)[number];
export type Market = 'spot' | 'perp';
export type Side = 'buy' | 'sell';

export interface InstrumentRules {
  exchange: Exchange;
  market: Market;
  symbol: string;
  instrument: string;
  base: string;
  quote: string;
  priceTick: string | null;
  priceSignificantFigures: number | null;
  /** Base units on spot, contract counts on perp. minQty and maxQty use the same unit. */
  qtyStep: string;
  contractSize: string;
  minQty: string | null;
  maxQty: string | null;
  minNotional: string | null;
  priceDecimals: number;
  qtyDecimals: number;
}

export interface Lookup {
  exchange: Exchange;
  market?: Market;
  symbol: string;
  fixture?: boolean;
}

export interface VenueContext extends InstrumentRules {
  bid: string;
  ask: string;
  midpoint: string;
}

export interface GridInput extends Lookup {
  lowerPrice: string;
  upperPrice: string;
  grids: number;
  mode?: 'arithmetic' | 'geometric';
  quotePerGrid?: string;
  totalQuote?: string;
  makerFeeBps?: string;
  midBufferBps?: string;
  maxOrderNotional?: string;
  maxTotalNotional?: string;
  maxOpenOrders?: number;
}

export interface Level {
  index: number;
  price: string;
  side: Side;
  quantity: string;
  notional: string;
  skip?: 'near_mid' | 'below_venue_min' | 'duplicate_tick' | 'cap_blocked';
}
