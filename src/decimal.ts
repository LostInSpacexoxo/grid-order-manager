import { Decimal } from 'decimal.js';

// Keep precision local to this package, including for non-terminating ratios.
export const D = Decimal.clone({ precision: 512 });

export function decimal(value: unknown, label: string): Decimal {
  if (
    typeof value !== 'string' ||
    value.length > 200 ||
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
  ) {
    throw new Error(`${label} must be a decimal string`);
  }
  const n = new D(value);
  if (
    !n.isFinite() ||
    n.e > 47 ||
    n.decimalPlaces() > 48 ||
    (n.isZero() && /[1-9]/.test(value.split(/e/i)[0]!))
  ) {
    throw new Error(`${label} exceeds the supported decimal range`);
  }
  return n;
}
