import type { SymbolInstanceObject } from '../../contracts/device';
import type { EntityId } from '../../contracts/document';
import type { Net } from '../../contracts/connectivity';
import type { TerminalFunctionKind } from '../../contracts/terminals';
import type { PotentialType, WireObject } from '../../contracts/wiring';
import { terminalLevelFunction } from '../stripRules';
import type { CheckContext } from './context';

/** Gemeinsame Fragen der Norm-Regeln an ein Netz. */

export function potentialTypes(ctx: CheckContext, ids: readonly EntityId[]): Set<PotentialType> {
  const out = new Set<PotentialType>();
  for (const id of ids) {
    const type = ctx.state.potentials.get(id)?.type;
    if (type !== undefined) out.add(type);
  }
  return out;
}

/** Direkte und über Durchgänge erreichte Potenzialarten. */
export function allPotentialTypes(ctx: CheckContext, net: Net): Set<PotentialType> {
  return potentialTypes(ctx, [...net.potentialIds, ...net.propagatedPotentialIds]);
}

/**
 * Netz, das PE und zugleich N, DC− oder PEN führt (Funktionserdung, gebrückter Sternpunkt): Farbe und Schalten
 * lassen sich dort nicht eindeutig beurteilen.
 */
export function isMixedProtectiveNet(types: ReadonlySet<PotentialType>): boolean {
  return types.has('PE') && (types.has('N') || types.has('DCMinus') || types.has('PEN'));
}

/**
 * Funktion der Klemmenebene, der ein Anschluss zugeordnet ist; `null`, wenn der Klemmentyp seine Ebenen nicht
 * unterscheidet (oder es keinen gibt).
 */
function assignedLevelFunction(
  ctx: CheckContext,
  o: SymbolInstanceObject,
  connectionId: string,
): TerminalFunctionKind | null {
  const ref = o.stripAssignments?.[connectionId];
  const entry = ref === undefined ? undefined : ctx.state.stripEntries.get(ref.entryId);
  if (ref === undefined || entry?.kind !== 'terminal' || entry.terminalTypeId === null) return null;
  const type = ctx.state.terminalTypes.get(entry.terminalTypeId);
  return type?.levelFunctions === undefined ? null : terminalLevelFunction(type, ref.level);
}

/**
 * Netz, an dem ein Anschluss erkennbar zum Schutzleitersystem gehört (Schutzerdungssymbol, PE-Klemme oder
 * Anschlussbezeichnung `PE`), auch ohne Potenzialverbinder. Hält Regeln zurück, die sonst falsch melden.
 * Nennt der Klemmentyp die Funktion je Ebene, gilt sie statt des Schaltzeichens: Die Außenleiterebene einer
 * Etagenklemme ist kein Schutzleiteranschluss, auch wenn die Klemme mit dem Schutzleiterzeichen gezeichnet ist.
 */
export function hasProtectivePin(ctx: CheckContext, net: Net): boolean {
  return net.pins.some((pin) => {
    const o = ctx.state.pageObjects.get(pin.objectId);
    if (o?.kind !== 'symbol') return false;
    const level = assignedLevelFunction(ctx, o, pin.connectionId);
    if (level !== null) return level === 'terminalPE';
    const kind = symbolFunction(ctx, o);
    if (kind === 'protectiveEarth' || kind === 'terminalPE') return true;
    return ctx.connectionName(o, pin.connectionId).toUpperCase() === 'PE';
  });
}

export function symbolFunction(ctx: CheckContext, o: SymbolInstanceObject) {
  return ctx.state.projectSymbols.get(o.symbolId)?.definition.functionKind;
}

/** Leitungen der geprüften Seiten in Zeichenreihenfolge. */
export function* checkedWires(ctx: CheckContext): Iterable<WireObject> {
  for (const page of ctx.checkedPages) {
    for (const o of ctx.objectsOnPage(page.id)) if (o.kind === 'wire') yield o;
  }
}
