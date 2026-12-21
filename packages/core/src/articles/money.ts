import { MoneyScale, QuantityScale } from '../contracts/articles';
import type { MoneyAmount, Quantity } from '../contracts/articles';

/**
 * Geldrechnung der Stückliste (ADR 0035, Contract `ComputeLineTotal`).
 *
 * Menge in 1/1000 Einheiten, Preis in 1/10 000 Währungseinheiten je Einheit. Zeilensumme =
 * Menge × Preis / 1000, kaufmännisch gerundet (halb weg von null) auf ganze 1/10 000. Zwischenwerte mit
 * `BigInt`, weil Menge × Preis die sichere Ganzzahlgrenze von `number` überschreiten kann
 * (Höchstmenge 10^9 × Höchstpreis 10^12).
 *
 * Beispiel: 8,5 m (8500) zu 1,85 €/m (18 500) → 157 250 (= 15,725 €).
 */
export function computeLineTotal(quantity: Quantity, unitPrice: MoneyAmount): MoneyAmount {
  if (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(unitPrice)) {
    throw new RangeError('quantity and unitPrice must be safe integers');
  }
  const product = BigInt(quantity) * BigInt(unitPrice);
  const scale = BigInt(QuantityScale);
  const negative = product < 0n;
  const abs = negative ? -product : product;
  // Halb weg von null: (|p| + scale/2) / scale
  const rounded = (abs + scale / 2n) / scale;
  const result = negative ? -rounded : rounded;
  if (result > BigInt(Number.MAX_SAFE_INTEGER) || result < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('line total exceeds the safe integer range');
  }
  return Number(result);
}

/**
 * Anzeige eines Geldbetrags (1/10 000) auf zwei Nachkommastellen, kaufmännisch gerundet (halb weg von null),
 * ohne Währungszeichen und ohne Tausendertrenner (`157250` → `15.73` bzw. `15,73`). Rein ganzzahlig, damit
 * die Rundung unabhängig von Gleitkomma bleibt; Golden-Tests nutzen sie für die Anzeigewerte.
 */
export function formatMoneyAmount(amount: MoneyAmount, decimalSeparator: ',' | '.' = '.'): string {
  if (!Number.isSafeInteger(amount)) throw new RangeError('amount must be a safe integer');
  const step = BigInt(MoneyScale / 100);
  const value = BigInt(amount);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const cents = (abs + step / 2n) / step;
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, '0');
  const sign = negative && cents !== 0n ? '-' : '';
  return `${sign}${whole.toString()}${decimalSeparator}${frac}`;
}
