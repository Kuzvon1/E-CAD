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
      f.poles.map((names, poleIndex) => ({
        functionIndex,
        poleIndex,
        kind: f.kind,
        contactKind: f.contactKind,
        circuit: f.circuit,
        contactClass: contactClassOf(f.kind, f.contactKind, f.circuit, names),
        names,
      })),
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
  return list.sort((a, b) => a.sortIndex - b.sortIndex || compareStrings(a.id, b.id));
}

/** Ganze Stücke von `quantity` (1/1000), bei Zubehör mal dessen Menge je Stück. Ohne Rundung nach oben. */
function wholePieces(quantity: number, perUnit?: number): number {
  if (perUnit === undefined) return Math.floor(quantity / QuantityScale);
  const product = quantity * perUnit;
  if (Number.isSafeInteger(product)) return Math.floor(product / (QuantityScale * QuantityScale));
  return Number((BigInt(quantity) * BigInt(perUnit)) / BigInt(QuantityScale * QuantityScale));
}

function duplicates(poles: readonly StockPole[]): readonly string[] {
  const owner = new Map<string, string>();
  const out = new Set<string>();
  for (const p of poles) {
    for (const name of p.names) {
      const first = owner.get(name);
      if (first === undefined) owner.set(name, p.functionKey);
      else if (first !== p.functionKey) out.add(name);
    }
  }
  return out.size < 2 ? [...out] : [...out].sort(createNaturalCompare());
}

export const resolveDeviceStock: ResolveDeviceStock = (lookup, deviceId) => {
  if (lookup.hasOwnModel(deviceId)) return null;
  const poles: StockPole[] = [];
  let complete = true;
  let truncated = false;

  const add = (
    a: ArticleAssignment,
    article: Article,
    origin: StockPole['origin'],
    source: string,
    pieces: number,
  ): void => {
    if (article.unit !== 'piece' || article.functions === undefined) return;
    const templates = templatesOf(article.functions);
    if (templates.length === 0) return;
    const count = Math.min(pieces, DeviceFunctionLimits.maxPiecesPerAssignment);
    if (count < pieces) truncated = true;
    for (let piece = 1; piece <= count; piece++) {
      for (const t of templates) {
        if (poles.length >= DeviceFunctionLimits.maxPolesPerDevice) {
          truncated = true;
          return;
        }
        const functionKey = `${a.id}/${source}/${article.id}/${String(piece)}/${String(t.functionIndex)}`;
        poles.push({
          key: `${functionKey}/${String(t.poleIndex)}`,
          functionKey,
          articleId: article.id,
          assignmentId: a.id,
          origin,
          piece,
          ...t,
        });
      }
    }
  };

  for (const a of effectiveDeviceAssignments(lookup, deviceId)) {
    const article = lookup.article(a.articleId);
    if (article?.functions === undefined) complete = false;
    if (article === undefined) continue;
    add(a, article, 'own', 'own', wholePieces(a.quantity));
    article.accessories.forEach((ref, i) => {
      const target = lookup.findArticle({
        manufacturer: ref.manufacturer === '' ? article.manufacturer : ref.manufacturer,
        orderNumber: ref.orderNumber,
      });
      if (target === undefined) return;
      add(a, target, 'accessory', `acc${String(i)}`, wholePieces(a.quantity, ref.quantity));
    });
  }
  if (poles.length === 0) return null;
  return { deviceId, poles, complete, duplicateNames: duplicates(poles), truncated };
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
