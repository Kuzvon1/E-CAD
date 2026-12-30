import type { ArticleFunction } from '../contracts/articleFunctions';
import { QuantityScale } from '../contracts/articles';
import type { Article, ArticleAssignment } from '../contracts/articles';
import type { DocumentState } from '../contracts/commands';
import { DeviceFunctionLimits } from '../contracts/deviceFunctions';
import type {
  DeviceFunctionLookup,
  DeviceFunctionStock,
  ResolveDeviceStock,
  StockPole,
} from '../contracts/deviceFunctions';
import { compareStrings, createNaturalCompare } from '../connectivity/natural';
import { changeoverByDigits } from './connectionPlaces';
import { contactClassOf } from './match';

/** Vorrat eines Betriebsmittels aus seinen Artikeln (ADR 0086). */

type PoleTemplate = Pick<
  StockPole,
  'functionIndex' | 'poleIndex' | 'kind' | 'contactKind' | 'circuit' | 'contactClass' | 'names'
>;

/** Pole eines Artikels, zwischengespeichert je (unveränderlicher) Funktionsliste. */
const templateCache = new WeakMap<readonly ArticleFunction[], readonly PoleTemplate[]>();

function templatesOf(functions: readonly ArticleFunction[]): readonly PoleTemplate[] {
  let known = templateCache.get(functions);
  if (known === undefined) {
    known = functions.flatMap((f, functionIndex) =>
      f.poles.map((written, poleIndex) => {
        // Tippfehler 11/14/12: Die Funktionsziffern sagen, welcher Anschluss welcher ist.
        const names = f.contactKind === 'CO' ? (changeoverByDigits(written) ?? written) : written;
        return {
          functionIndex,
          poleIndex,
          kind: f.kind,
          contactKind: f.contactKind,
          circuit: f.circuit,
          contactClass: contactClassOf(f.kind, f.contactKind, f.circuit, names),
          names,
        };
      }),
    );
    templateCache.set(functions, known);
  }
  return known;
}

/** Wirksame Teile-Zuordnungen, sortiert. Dieselbe Variantenregel wie `effectiveAssignments` (ADR 0035). */
export function effectiveDeviceAssignments(
  lookup: DeviceFunctionLookup,
  deviceId: string,
): readonly ArticleAssignment[] {
  const parts = lookup.assignmentsOfDevice(deviceId).filter((a) => a.purpose === 'part');
  const variant = lookup.activeVariant;
  const chosen = variant === '' ? [] : parts.filter((a) => a.variant === variant);
  const list = chosen.length > 0 ? chosen : parts.filter((a) => a.variant === '');
  if (list.length < 2) return list;
  return list.sort((a, b) => a.sortIndex - b.sortIndex || compareStrings(a.id, b.id));
}

/** Ganze Stücke von `quantity` (1/1000), bei Zubehör mal dessen Menge je Stück. Ohne Rundung nach oben. */
function wholePieces(quantity: number, perUnit?: number): number {
  if (perUnit === undefined) return Math.floor(quantity / QuantityScale);
  const product = quantity * perUnit;
  if (Number.isSafeInteger(product)) return Math.floor(product / (QuantityScale * QuantityScale));
  return Number((BigInt(quantity) * BigInt(perUnit)) / BigInt(QuantityScale * QuantityScale));
}

const pieceOf = (p: StockPole): string => p.functionKey.slice(0, p.functionKey.lastIndexOf('/'));

/**
 * Stehen zwei Pole mit einem gemeinsamen Namen im Widerspruch? Innerhalb eines Stücks teilen sich Kontakte zu Recht
 * einen Anschluss (Wahlschalter 1/2, 1/3, 1/4). Doppelt ist ein Kontakt dort nur, wenn alle seine Namen am anderen
 * vorkommen; zwischen Stücken und Artikeln ist es jeder gleiche Name.
 */
function clash(a: StockPole, b: StockPole): boolean {
  if (a.functionKey === b.functionKey) return false;
  if (pieceOf(a) !== pieceOf(b)) return true;
  const within = (x: StockPole, y: StockPole): boolean => x.names.every((n) => y.names.includes(n));
  return within(a, b) || within(b, a);
}

function duplicates(poles: readonly StockPole[]): readonly string[] {
  const owners = new Map<string, StockPole[]>();
  const out = new Set<string>();
  for (const p of poles) {
    for (const name of p.names) {
      const list = owners.get(name);
      if (list === undefined) owners.set(name, [p]);
      else if (!out.has(name)) {
        if (list.some((o) => clash(o, p))) out.add(name);
        else list.push(p);
      }
    }
  }
  return out.size < 2 ? [...out] : [...out].sort(createNaturalCompare());
}

/** Pole eines Artikels in einer Zuordnung. */
interface Contribution {
  readonly poles: readonly StockPole[];
  readonly truncated: boolean;
  duplicateNames(): readonly string[];
}
const NoContribution: Contribution = { poles: [], truncated: false, duplicateNames: () => [] };

function contribution(
  a: ArticleAssignment,
  article: Article,
  origin: StockPole['origin'],
  source: string,
  pieces: number,
): Contribution {
  if (article.unit !== 'piece' || article.functions === undefined) return NoContribution;
  const templates = templatesOf(article.functions);
  if (templates.length === 0) return NoContribution;
  const count = Math.min(pieces, DeviceFunctionLimits.maxPiecesPerAssignment);
  const poles: StockPole[] = [];
  for (let piece = 1; piece <= count; piece++) {
    const prefix = `${a.id}/${source}/${article.id}/${String(piece)}/`;
    for (const t of templates) {
      const functionKey = prefix + String(t.functionIndex);
      poles.push({
        key: `${functionKey}/${String(t.poleIndex)}`,
        functionKey,
        articleId: article.id,
        assignmentId: a.id,
        origin,
        piece,
        functionIndex: t.functionIndex,
        poleIndex: t.poleIndex,
        kind: t.kind,
        contactKind: t.contactKind,
        circuit: t.circuit,
        contactClass: t.contactClass,
        names: t.names,
      });
    }
  }
  let names: readonly string[] | null = null;
  return { poles, truncated: count < pieces, duplicateNames: () => (names ??= duplicates(poles)) };
}

/** Vorrat aus einer einzigen Funktion, für die Vorschau im Artikeleditor. */
export function stockOfFunction(fn: ArticleFunction): DeviceFunctionStock {
  const id = 'preview';
  const poles = templatesOf([fn]).map((t): StockPole => ({
    ...t,
    key: String(t.poleIndex),
    functionKey: id,
    articleId: id,
    assignmentId: id,
    origin: 'own',
    piece: 1,
  }));
  return { deviceId: id, poles, complete: true, duplicateNames: [], truncated: false };
}

/** Eigene Pole je Zuordnung; beide Objekte sind unveränderlich, eine Änderung ergibt neue. */
const ownCache = new WeakMap<
  ArticleAssignment,
  { readonly article: Article; readonly value: Contribution }
>();

function ownContribution(a: ArticleAssignment, article: Article): Contribution {
  const known = ownCache.get(a);
  if (known?.article === article) return known.value;
  const value = contribution(a, article, 'own', 'own', wholePieces(a.quantity));
  ownCache.set(a, { article, value });
  return value;
}

export const resolveDeviceStock: ResolveDeviceStock = (lookup, deviceId) => {
  if (lookup.hasOwnModel(deviceId)) return null;
  const parts: Contribution[] = [];
  let complete = true;
  const add = (part: Contribution): void => {
    if (part.poles.length > 0) parts.push(part);
  };
  for (const a of effectiveDeviceAssignments(lookup, deviceId)) {
    const article = lookup.article(a.articleId);
    if (article?.functions === undefined) complete = false;
    if (article === undefined) continue;
    add(ownContribution(a, article));
    article.accessories.forEach((ref, i) => {
      const target = lookup.findArticle({
        manufacturer: ref.manufacturer === '' ? article.manufacturer : ref.manufacturer,
        orderNumber: ref.orderNumber,
      });
      if (target === undefined) {
        // Das Gerät hat vielleicht Kontakte, die hier niemand kennt; `article.accessoryMissing` meldet die Lücke.
        complete = false;
        return;
      }
      const pieces = wholePieces(a.quantity, ref.quantity);
      add(contribution(a, target, 'accessory', `acc${String(i)}`, pieces));
    });
  }
  const [first] = parts;
  if (first === undefined) return null;
  const limit = DeviceFunctionLimits.maxPolesPerDevice;
  const all = parts.length === 1 ? first.poles : parts.flatMap((p) => p.poles);
  const poles = all.length > limit ? all.slice(0, limit) : all;
  return {
    deviceId,
    poles,
    complete,
    duplicateNames: poles === first.poles ? first.duplicateNames() : duplicates(poles),
    truncated: all.length > limit || parts.some((p) => p.truncated),
  };
};

/** `DeviceFunctionLookup` über einem Zustand. */
export function createDeviceFunctionLookup(state: DocumentState): DeviceFunctionLookup {
  return {
    assignmentsOfDevice: (id) => {
      const out: ArticleAssignment[] = [];
      for (const aid of state.getAssignmentIds({ kind: 'device', id })) {
        const a = state.articleAssignments.get(aid);
        if (a !== undefined) out.push(a);
      }
      return out;
    },
    article: (id) => state.articles.get(id),
    findArticle: (key) => state.findArticleByKey(key),
    hasOwnModel: (id) =>
      state.getStripByDevice(id) !== undefined ||
      state.getCableByDevice(id) !== undefined ||
      state.getPlcModuleByDevice(id) !== undefined,
    activeVariant: state.settings.articles.activeVariant,
  };
}

/** Vorrat im gespeicherten Zustand. */
export const getDeviceStock = (
  state: DocumentState,
  deviceId: string,
): DeviceFunctionStock | null => resolveDeviceStock(createDeviceFunctionLookup(state), deviceId);
