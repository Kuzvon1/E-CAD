import {
  changeoverByDigits,
  previewFunctionNames,
  resolveContactPoles,
  type ArticleFunction,
  type FunctionKind,
  type SymbolDefinition,
} from '@ecad/core';
import { builtinLibraries } from './libraries';

/** Nachschlagen eines Schaltzeichens. `SymbolCatalog.getSymbol` passt; Projektsymbole ergänzt der Aufrufer. */
export type FunctionSymbolLookup = (libraryId: string, key: string) => SymbolDefinition | undefined;

/** Ein Schaltzeichen, mit dem eine Funktion (oder ein Teil ihrer Pole) gezeichnet wird. */
export interface FunctionSymbolChoice {
  readonly libraryId: string;
  readonly key: string;
  readonly definition: SymbolDefinition;
  /** Index in `ArticleFunction.poles`, aufsteigend. */
  readonly poleIndices: readonly number[];
}

/** Austauschbar beim Zeichnen (ADR 0086). */
const CoilKinds: ReadonlySet<FunctionKind> = new Set(['coil', 'contactorCoil', 'relayCoil']);

/**
 * Vorrang, wo mehrere Schaltzeichen dieselbe Funktionsart tragen und das erste nach Schlüssel nicht das übliche ist.
 * Fremde Schlüssel (`contact.power.no` bei `contactNO`) erweitern die Auswahl der Funktionsart.
 */
const Preferred: Readonly<Partial<Record<FunctionKind, readonly string[]>>> = {
  contactNO: ['contact.no', 'contact.power.no'],
  pushbuttonNO: ['push.no'],
  pushbuttonNC: ['push.nc'],
  proximitySensor: ['prox.ind.2w.no', 'prox.ind.2w.nc', 'prox.ind.3w.no'],
  photoelectricSensor: ['photo.3w.no'],
  motor: ['motor.3ph'],
  meter: ['meter.general'],
  counter: ['counter.pulse'],
};

interface Candidate {
  readonly libraryId: string;
  readonly definition: SymbolDefinition;
}

/** Allpolige mitgelieferte Schaltzeichen je Funktionsart in der Reihenfolge der Wahl. */
const candidates: ReadonlyMap<FunctionKind, readonly Candidate[]> = (() => {
  const all = builtinLibraries.flatMap((l) =>
    l.symbols
      .filter((s) => s.representation === 'multiLine')
      .map((definition): Candidate => ({ libraryId: l.libraryId, definition })),
  );
  const result = new Map<FunctionKind, readonly Candidate[]>();
  for (const kind of new Set(all.map((c) => c.definition.functionKind))) {
    const first = (Preferred[kind] ?? []).flatMap((key) =>
      all.filter((c) => c.definition.key === key),
    );
    const rest = all.filter((c) => c.definition.functionKind === kind && !first.includes(c));
    result.set(kind, [...first, ...rest]);
  }
  return result;
})();

type Poles = ArticleFunction['poles'];

/** Kontaktart, Stromkreis und Polzahl passen; ohne Kontaktart Funktionsart und Zahl der Anschlüsse. */
function fits(f: ArticleFunction, poles: Poles, def: SymbolDefinition): boolean {
  const drawn = resolveContactPoles(def);
  if (f.contactKind !== null) {
    return (
      drawn.length === poles.length &&
      drawn.every((p) => p.kind === f.contactKind && p.circuit === f.circuit)
    );
  }
  const sameKind =
    def.functionKind === f.kind || (CoilKinds.has(def.functionKind) && CoilKinds.has(f.kind));
  return sameKind && drawn.length === 0 && def.connections.length === poles.flat().length;
}

/**
 * Zeitwechsler nach den üblichen Funktionsziffern 5/6/8 (15/16/18), auch in anderer Reihenfolge eingegeben. Die Art der
 * Verzögerung steht dort nicht.
 */
const isTimedChangeover = (f: ArticleFunction): boolean =>
  f.contactKind === 'CO' &&
  f.poles.every(
    (names) => (changeoverByDigits(names) ?? names).map((n) => n.slice(-1)).join('') === '568',
  );

function defaultFor(f: ArticleFunction, poles: Poles): Candidate | null {
  let list = (candidates.get(f.kind) ?? []).filter((c) => fits(f, poles, c.definition));
  if (f.contactKind !== null) {
    if (f.kind === 'contactCO' && isTimedChangeover(f)) {
      list = list.filter((c) => c.definition.key === 'contact.co.ondelay');
    }
    return list[0] ?? null;
  }
  // Gleich viele Anschlüsse heißt nicht gleiche Anschlüsse: Der Schutzleiter muss auf beiden Seiten vorkommen, danach
  // entscheidet die Zahl gleicher Bezeichnungen, bei Gleichstand die Reihenfolge.
  const names = new Set(poles.flat());
  const drawnNames = (c: Candidate): readonly string[] =>
    c.definition.connections.map((x) => x.defaultName);
  const same = (c: Candidate): number => drawnNames(c).filter((n) => names.has(n)).length;
  list = list.filter((c) => drawnNames(c).includes('PE') === names.has('PE'));
  return list.reduce<Candidate | null>(
    (best, c) => (best === null || same(c) > same(best) ? c : best),
    null,
  );
}

/**
 * Schaltzeichen für eine Funktion eines Artikels (M14, ADR 0085):
 * 1. das bevorzugte, wenn es sich finden lässt und passt,
 * 2. sonst ein mitgeliefertes nach Funktionsart mit genau dieser Polzahl,
 * 3. sonst je Pol ein einpoliges,
 * 4. sonst `null`: nicht zeichenbar, die Oberfläche sagt das.
 *
 * Anschlussbezeichnungen vergibt der Aufrufer; Wechsler stehen in `f.poles` in der üblichen Schreibweise 11/12/14 und
 * müssen dafür mit core `swapChangeoverOrder` umgesetzt werden.
 */
export function resolveFunctionSymbols(
  f: ArticleFunction,
  findSymbol: FunctionSymbolLookup,
): readonly FunctionSymbolChoice[] | null {
  const allPoles = f.poles.map((_, i) => i);
  if (f.symbol !== undefined) {
    const { libraryId, key } = f.symbol;
    const definition = findSymbol(libraryId, key);
    if (definition !== undefined && fits(f, f.poles, definition)) {
      return [{ libraryId, key, definition, poleIndices: allPoles }];
    }
  }
  const choice = (c: Candidate, poleIndices: readonly number[]): FunctionSymbolChoice => ({
    libraryId: c.libraryId,
    key: c.definition.key,
    definition: c.definition,
    poleIndices,
  });
  const whole = defaultFor(f, f.poles);
  if (whole !== null) return [choice(whole, allPoles)];
  if (f.poles.length < 2) return null;
  const single: FunctionSymbolChoice[] = [];
  for (const [i, pole] of f.poles.entries()) {
    const c = defaultFor(f, [pole]);
    if (c === null) return null;
    single.push(choice(c, [i]));
  }
  return single;
}

/**
 * Heißen am Schaltzeichen dieser Funktion mehrere Anschlüsse anders als am Artikel? Dann sind sie nur der Reihe nach
 * zugeordnet und der Anwender soll es prüfen.
 */
export function hasUncertainNames(f: ArticleFunction, findSymbol: FunctionSymbolLookup): boolean {
  if (f.contactKind !== null || f.poles.flat().length < 2) return false;
  return (resolveFunctionSymbols(f, findSymbol) ?? []).some(
    (c) => previewFunctionNames(c.definition, f, c.poleIndices).uncertain,
  );
}
