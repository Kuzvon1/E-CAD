import {
  FunctionDefinitions,
  computeDeviceOccupancy,
  nameFromStock,
  resolveDeviceStock,
} from '@ecad/core';
import {
  QuantityScale,
  type Article,
  type ArticleData,
  type ArticleFunction,
  type DeviceFunctionOccupancy,
  type DeviceFunctionStock,
  type DocumentState,
  type DrawnPole,
  type EntityId,
  type StockPole,
  type SymbolCatalog,
  type SymbolDefinition,
  type SymbolSource,
} from '@ecad/core/contracts';
import { resolveFunctionSymbols } from '@ecad/symbols';
import { keyText } from '../articles/articleForm';

/** Ein Schaltzeichen, das von einem Gerät noch zu setzen ist (M14, ADR 0086, 0087). */
export interface FunctionStep {
  /** Gleich, solange dieselben Pole gemeint sind; nur zur Laufzeit. */
  readonly key: string;
  /** Gewählte Pole für `PlaceSymbolInput.preferredFunctions`. */
  readonly poleKeys: readonly string[];
  readonly fn: ArticleFunction;
  /** Anschlüsse je Pol in der Schreibweise des Artikels. */
  readonly names: readonly (readonly string[])[];
  /** `null`: kein passendes Schaltzeichen. */
  readonly symbol: StepSymbol | null;
}

export interface StepSymbol {
  readonly source: SymbolSource;
  readonly definition: SymbolDefinition;
  /** Abweichende Anschlussnamen, wie sie das Setzen vergibt; für die Vorschau. */
  readonly connectionNames: Readonly<Record<string, string>>;
  /** Mehrere Anschlüsse heißen am Artikel anders als im Schaltzeichen und sind nur der Reihe nach zugeordnet. */
  readonly uncertain: boolean;
}

/** Schaltzeichen aus Projekt und Katalog. */
export interface SymbolFinder {
  readonly catalog: SymbolCatalog;
  readonly state: Pick<DocumentState, 'findProjectSymbol'> | null;
}

/** Die Fassung des Projekts geht vor: Sie wird auch gesetzt (ADR 0014). */
function definitionOf(
  finder: SymbolFinder,
  libraryId: string,
  key: string,
): SymbolDefinition | undefined {
  return (
    finder.state?.findProjectSymbol(libraryId, key)?.definition ??
    finder.catalog.getSymbol(libraryId, key)
  );
}

function sourceOf(finder: SymbolFinder, libraryId: string, key: string): SymbolSource | null {
  const definition = finder.catalog.getSymbol(libraryId, key);
  const info = finder.catalog.libraries().find((l) => l.libraryId === libraryId);
  if (definition !== undefined && info !== undefined) {
    return {
      type: 'library',
      libraryId,
      libraryVersion: info.version,
      connectionGrid: info.connectionGrid,
      definition,
    };
  }
  const own = finder.state?.findProjectSymbol(libraryId, key);
  return own === undefined ? null : { type: 'project', projectSymbolId: own.id };
}

interface Part {
  readonly symbol: FunctionStep['symbol'];
  /** Index in den übergebenen Polen. */
  readonly poles: readonly number[];
}

/**
 * Schaltzeichen für die Pole einer Funktion. Genommen wird nur, was genau diese Pole auch bekommt: Ein bevorzugtes
 * Schaltzeichen anderer Bauart (gewöhnlich statt verzögert) bekäme sonst die Namen eines anderen Kontakts.
 */
function partsOf(
  fn: ArticleFunction,
  poles: readonly StockPole[],
  stock: DeviceFunctionStock,
  occupied: readonly DrawnPole[],
  finder: SymbolFinder,
): readonly Part[] {
  const open: ArticleFunction =
    poles.length === fn.poles.length ? fn : { ...fn, poles: poles.map((p) => p.names) };
  const variants = open.symbol === undefined ? [open] : [open, { ...open, symbol: undefined }];
  for (const variant of variants) {
    const choices = resolveFunctionSymbols(variant, (library, key) =>
      definitionOf(finder, library, key),
    );
    if (choices === null) continue;
    const parts: Part[] = [];
    for (const choice of choices) {
      const source = sourceOf(finder, choice.libraryId, choice.key);
      const definition = definitionOf(finder, choice.libraryId, choice.key) ?? choice.definition;
      const keys = choice.poleIndices.map((i) => poles[i]?.key ?? '');
      const {
        taken,
        connectionNames,
        uncertain = false,
      } = nameFromStock({
        definition,
        connectionNames: {},
        stock,
        occupied,
        preferred: keys,
      });
      // Schaltzeichen ohne Kontakte melden nur den ersten Pol der ganzen Funktion.
      const needed = fn.contactKind === null ? keys.slice(0, 1) : keys;
      if (source === null || !needed.every((key) => taken.includes(key))) break;
      parts.push({
        symbol: { source, definition, connectionNames, uncertain },
        poles: choice.poleIndices,
      });
    }
    if (parts.length === choices.length) return parts;
  }
  return [{ symbol: null, poles: poles.map((_, i) => i) }];
}

function stepsOf(
  stock: DeviceFunctionStock,
  free: readonly StockPole[],
  occupied: readonly DrawnPole[],
  article: (id: EntityId) => ArticleData | undefined,
  finder: SymbolFinder,
): readonly FunctionStep[] {
  const groups = new Map<string, StockPole[]>();
  for (const pole of free) {
    const group = groups.get(pole.functionKey);
    if (group === undefined) groups.set(pole.functionKey, [pole]);
    else group.push(pole);
  }
  // Weitere Stücke desselben Artikels ergeben dieselben Schaltzeichen.
  const known = new Map<string, readonly Part[]>();
  const steps: FunctionStep[] = [];
  for (const poles of groups.values()) {
    const [first] = poles;
    const fn =
      first === undefined ? undefined : article(first.articleId)?.functions?.[first.functionIndex];
    if (first === undefined || fn === undefined) continue;
    const id = [first.articleId, first.functionIndex, ...poles.map((p) => p.poleIndex)].join('/');
    let parts = known.get(id);
    if (parts === undefined) {
      parts = partsOf(fn, poles, stock, occupied, finder);
      known.set(id, parts);
    }
    for (const part of parts) {
      const own = part.poles.flatMap((i) => poles[i] ?? []);
      const poleKeys = own.map((p) => p.key);
      steps.push({
        key: poleKeys.join('|'),
        poleKeys,
        fn,
        names: own.map((p) => p.names),
        symbol: part.symbol,
      });
    }
  }
  return steps;
}

export interface DeviceFunctions {
  readonly occupancy: DeviceFunctionOccupancy;
  /** Freie Funktionen in der Reihenfolge des Vorrats. */
  readonly steps: readonly FunctionStep[];
}

/** `null`: Gerät ohne Artikel mit Funktionen. */
export function deviceFunctions(
  state: DocumentState,
  deviceId: EntityId,
  catalog: SymbolCatalog,
): DeviceFunctions | null {
  const occupancy = computeDeviceOccupancy(state, deviceId);
  if (occupancy === null) return null;
  const steps = stepsOf(
    occupancy.stock,
    occupancy.free,
    occupancy.drawn.map((d) => d.drawn),
    (id) => state.articles.get(id),
    { catalog, state },
  );
  return { occupancy, steps };
}

const PlannedId = 'planned';

/** Was ein Gerät aus diesem Artikel zu setzen hätte, bevor es das Gerät gibt. */
export function plannedFunctions(
  article: ArticleData,
  accessories: readonly ArticleData[],
  finder: SymbolFinder,
): readonly FunctionStep[] {
  const main: Article = { ...article, id: PlannedId };
  const others = accessories.map((a, i): Article => ({ ...a, id: `${PlannedId}-${String(i)}` }));
  const all = new Map([main, ...others].map((a) => [a.id, a]));
  const stock = resolveDeviceStock(
    {
      assignmentsOfDevice: () => [
        {
          id: PlannedId,
          articleId: PlannedId,
          owner: { kind: 'device', id: PlannedId },
          sortIndex: 0,
          quantity: QuantityScale,
          quantityMode: 'fixed',
          purpose: 'part',
          variant: '',
        },
      ],
      article: (id) => all.get(id),
      findArticle: (key) => others.find((a) => keyText(a) === keyText(key)),
      hasOwnModel: () => false,
      activeVariant: '',
    },
    PlannedId,
  );
  return stock === null ? [] : stepsOf(stock, stock.poles, [], (id) => all.get(id), finder);
}

/** Hauptsymbol: erste zeichenbare Hauptfunktion, sonst die erste zeichenbare Funktion. */
export function mainStep(steps: readonly FunctionStep[]): FunctionStep | null {
  const drawable = steps.filter((s) => s.symbol !== null);
  return drawable.find((s) => FunctionDefinitions[s.fn.kind].isMainFunction) ?? drawable[0] ?? null;
}

/** „Schließer 13/14“, bei mehreren Polen „Hauptkontakt 1/2 3/4 5/6“, bei geratener Lage mit „Anschlüsse prüfen“. */
export function functionLabel(
  step: Pick<FunctionStep, 'fn' | 'names' | 'symbol'>,
  t: (key: string) => string,
): string {
  const names = step.names.map((n) => n.join('/')).join(' ');
  const text = step.fn.text === undefined ? '' : ` (${step.fn.text})`;
  const check = step.symbol?.uncertain === true ? ` – ${t('deviceInsert.checkNames')}` : '';
  return `${t(`functions.${step.fn.kind}`)} ${names}${text}${check}`;
}
