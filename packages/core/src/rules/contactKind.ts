import type { ContactKind } from '../contracts/device';
import type { SymbolDefinition } from '../contracts/symbol';
import { FunctionDefinitions } from './functionDefinitions';

/**
 * Kontaktart eines Symbols: das Feld `contactKind` der Definition (falls gesetzt) überschreibt den
 * Standard der Funktionstabelle. So können Öffner-Varianten (z. B. `prox.ind.3w.nc`) dieselbe
 * Funktionsart wie die Schließer-Variante nutzen. `null` = Symbol ohne Kontaktart.
 */
export function resolveContactKind(
  def: Pick<SymbolDefinition, 'functionKind' | 'contactKind'>,
): ContactKind | null {
  return def.contactKind ?? FunctionDefinitions[def.functionKind].contactKind;
}
