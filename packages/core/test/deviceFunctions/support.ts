import {
  FunctionDefinitions,
  assignArticle,
  computeDeviceOccupancy,
  getDeviceStock,
  updateSymbolInstance,
  type ArticleData,
  type ArticleFunction,
  type AssignArticleInput,
  type ContactCircuit,
  type ContactKind,
  type DrawnPole,
  type EntityId,
  type FunctionKind,
  type StockPole,
  type SymbolInstanceObject,
} from '../../src/index';
import { articleData } from '../articlesHelpers';
import { def, must } from '../helpers';
import { put, type Bench, type PlaceOptions } from '../wiring/placementHelpers';

/** Funktion aus Namen wie `13/14` oder `1/2 3/4 5/6` (je Pol ein Wort); Kontaktart aus der Tabelle. */
export function fn(
  kind: FunctionKind,
  poles: string,
  contactKind: ContactKind | null = FunctionDefinitions[kind].contactKind,
  circuit: ContactCircuit = 'auxiliary',
): ArticleFunction {
  return {
    kind,
    contactKind,
    circuit: contactKind === null ? null : circuit,
    poles: poles.split(' ').map((p) => p.split('/')),
  };
}
/** Schließer, Öffner, Wechsler: eine Funktion je Wort. */
const each =
  (kind: FunctionKind) =>
  (poles: string): ArticleFunction[] =>
    poles.split(' ').map((p) => fn(kind, p));
export const NO = each('contactNO');
export const NC = each('contactNC');
export const CO = each('contactCO');
export const coil = (names = 'A1/A2', kind: FunctionKind = 'contactorCoil'): ArticleFunction =>
  fn(kind, names);
export const main = (poles: string, kind: FunctionKind = 'powerContactNO'): ArticleFunction =>
  fn(kind, poles, 'NO', 'main');

export const article = (
  orderNumber: string,
  functions?: readonly ArticleFunction[],
  over: Partial<ArticleData> = {},
): ArticleData =>
  articleData(orderNumber, { ...(functions === undefined ? {} : { functions }), ...over });

export function assign(
  b: Bench,
  deviceId: EntityId,
  data: ArticleData,
  over: Partial<AssignArticleInput> = {},
): void {
  must(
    b.editor.execute(
      assignArticle({
        owners: [{ kind: 'device', id: deviceId }],
        article: data,
        quantity: 1000,
        ...over,
      }),
    ),
  );
}

let column = 0;
/** Symbol an die nächste freie Spalte; ohne `deviceId` neues Gerät. */
export function drop(
  b: Bench,
  key: string,
  deviceId?: EntityId,
  options: PlaceOptions & { readonly x?: number; readonly y?: number } = {},
): SymbolInstanceObject {
  if (options.x === undefined) column += 1;
  return put(b, key, options.x ?? column * 1000, options.y ?? 4000, {
    ...options,
    ...(deviceId === undefined ? {} : { deviceId }),
  });
}

export const deviceOf = (o: SymbolInstanceObject): EntityId => def(o.deviceId);

/** Wirksame Namen in Anschlussreihenfolge des Symbols. */
export function namesOf(b: Bench, id: EntityId): string {
  const i = def(b.state().pageObjects.get(id)) as SymbolInstanceObject;
  return def(b.state().projectSymbols.get(i.symbolId))
    .definition.connections.map((c) => i.connectionNames[c.id] ?? c.defaultName)
    .join('/');
}

/** Namen von Hand setzen, in Anschlussreihenfolge des Symbols. */
export function rename(b: Bench, id: EntityId, names: string): void {
  const i = def(b.state().pageObjects.get(id)) as SymbolInstanceObject;
  const ids = def(b.state().projectSymbols.get(i.symbolId)).definition.connections;
  const list = names.split('/');
  must(
    b.editor.execute(
      updateSymbolInstance(id, {
        connectionNames: Object.fromEntries(ids.map((c, k) => [c.id, list[k] ?? ''])),
      }),
    ),
  );
}

export const joined = (p: { readonly names: readonly string[] }): string => p.names.join('/');

export const stockNames = (b: Bench, deviceId: EntityId): string[] =>
  (getDeviceStock(b.state(), deviceId)?.poles ?? []).map(joined);

/** `Namen Status` je gezeichnetem Pol und die freien Pole. */
export function occupancy(b: Bench, deviceId: EntityId) {
  const o = def(computeDeviceOccupancy(b.state(), deviceId));
  return {
    drawn: o.drawn.map((r) => `${joined(r.drawn)} ${r.status}`),
    free: o.free.map(joined),
  };
}

let serial = 0;
/** Gezeichnete Pole ohne Dokument; Pole einer Funktion bilden ein Schaltzeichen. */
export function drawnOf(functions: readonly ArticleFunction[]): DrawnPole[] {
  return functions.flatMap((f) => {
    const objectId = `drawn-${String(++serial)}`;
    const poles = f.contactKind === null ? [f.poles.flat()] : f.poles;
    return poles.map((names, poleIndex) => ({
      objectId,
      poleIndex,
      connectionIds: names.map((_, i) => `c${String(poleIndex)}-${String(i)}`),
      kind: f.kind,
      contactKind: f.contactKind,
      circuit: f.circuit,
      contactClass: contactClass(f, names),
      names,
    }));
  });
}

/** Klassen für Tests noch einmal, unabhängig vom Programm. */
export function contactClass(
  f: Pick<ArticleFunction, 'kind' | 'contactKind'>,
  names: readonly string[],
): StockPole['contactClass'] {
  if (f.contactKind === null) return null;
  if (f.kind.endsWith('Early')) return 'early';
  if (f.kind.endsWith('Late')) return 'late';
  if (f.kind.endsWith('OnDelay')) return 'onDelay';
  if (f.kind.endsWith('OffDelay')) return 'offDelay';
  if (f.kind.startsWith('thermalContact')) return 'overload';
  const digits = names.map((n) => n.slice(-1)).join('');
  return f.kind === 'contactCO' && f.contactKind === 'CO' && digits === '568'
    ? 'timed'
    : 'standard';
}
