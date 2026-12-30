import type { ArticleData } from '../contracts/articles';
import { QuantityScale } from '../contracts/articles';
import type {
  ArticleCandidate,
  ArticleSuggestion,
  DeviceFunctionLookup,
  DrawnPole,
  GetRequiredPoles,
  StockPole,
  SuggestArticles,
} from '../contracts/deviceFunctions';
import { articleKeyString } from '../articles/validateArticle';
import { compareStrings, createNaturalCompare } from '../connectivity/natural';
import { drawnPolesOfDevice } from './drawn';
import { nameSetKey } from './match';
import { FittingPasses, StockPool, drawnUnits, splitShared } from './pool';
import { planNames } from './planNames';
import { createDeviceFunctionLookup, resolveDeviceStock } from './stock';

/** Bedarf und Vorschlag (ADR 0089). Abgedeckt wird nach Art, nicht nach Namen. */

const NoNames: ReadonlySet<string> = new Set();

/**
 * Belegt den Vorrat mit den Einheiten und liefert, was übrig bleibt: mehrpolige Hauptkontakte (größte zuerst, in die
 * kleinste ausreichende Funktion), Schaltzeichen ohne Kontakte, Wechsler, Öffner und Schließer mit gemeinsamem Anschluss,
 * dann gleiche Funktionsart, gleichwertige und zuletzt Schließer und Öffner aus übrigen Wechslern.
 */
function cover(pool: StockPool, units: readonly (readonly DrawnPole[])[]): Set<DrawnPole> {
  const open = new Set(units.flat());
  const use = (unit: readonly DrawnPole[], slots: ReturnType<StockPool['findUnitFree']>): void => {
    if (slots === null) return;
    for (const s of slots) pool.take(s);
    for (const d of unit) open.delete(d);
  };
  const size = (unit: readonly DrawnPole[]): number =>
    unit.length > 1 ? unit.length : (unit[0]?.names.length ?? 0);
  const bySize = (list: (readonly DrawnPole[])[]): (readonly DrawnPole[])[] =>
    list.sort((a, b) => size(b) - size(a));

  // Dieselbe Trennung wie in der Vergabe, sonst nennte der Vorschlag Artikel, die der Tausch nicht abdeckt.
  const { shared, rest } = splitShared(units.flat(), (d) => d.objectId);
  const separate = drawnUnits(rest);
  for (const unit of bySize(separate.filter((u) => u.length > 1))) {
    use(unit, pool.findUnitSmallest(unit));
  }
  const single = separate.filter((u) => u.length === 1);
  const others = bySize(single.filter((u) => u[0]?.contactKind === null));
  const changeovers = single.filter((u) => u[0]?.contactKind === 'CO');
  const contacts = single.filter((u) => u[0]?.contactKind === 'NO' || u[0]?.contactKind === 'NC');
  for (const group of [others, changeovers, null, contacts]) {
    if (group === null) {
      for (const s of shared) use(s, pool.findShared(s, NoNames));
      continue;
    }
    for (const level of ['exact', 'equivalent', 'changeoverHalf'] as const) {
      for (const unit of group) {
        if (unit[0] !== undefined && open.has(unit[0])) {
          use(unit, pool.findUnitFree(unit, NoNames, [level]));
        }
      }
    }
  }
  return open;
}

/**
 * Zweite Darstellung derselben Funktion ohne Kontakt (Spule auf einer duplizierten Seite): gleiche Art, gleiche Namen.
 * Sie braucht keinen zweiten Artikel. Kontakte zählen dagegen jedes Mal, weil in älteren Projekten jeder Schließer
 * 13/14 heißt.
 */
function withoutRepeatedDevices(drawn: readonly DrawnPole[]): DrawnPole[] {
  const seen = new Set<string>();
  return drawn.filter((d) => {
    if (d.contactKind !== null) return true;
    const key = `${d.kind}\u0000${nameSetKey(d.names)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const getRequiredPoles: GetRequiredPoles = (state, deviceId, keepAssignmentIds) => {
  const lookup = createDeviceFunctionLookup(state);
  if (lookup.hasOwnModel(deviceId)) return [];
  const drawn = withoutRepeatedDevices(drawnPolesOfDevice(state, deviceId));
  const keep = new Set(keepAssignmentIds);
  const poles = (resolveDeviceStock(lookup, deviceId)?.poles ?? []).filter((p) =>
    keep.has(p.assignmentId),
  );
  if (poles.length === 0) return drawn;
  const pool = new StockPool(poles);
  let units: DrawnPole[][] = drawnUnits(drawn);
  // Was schon richtig heißt, bleibt bei seinem Artikel; gefordert wird der Kontakt ohne eigenen Pol.
  for (const pass of FittingPasses) {
    units = units.filter((unit) => {
      const slots = pool.findUnitNamed(unit, pass);
      for (const s of slots ?? []) pool.take(s);
      return slots === null;
    });
  }
  const open = cover(pool, units);
  return drawn.filter((d) => open.has(d));
};

const CandidateDevice = 'candidate';
const MainId = 'main';

/** Vorrat eines Artikels, als wäre er mit einem Stück zugeordnet. */
function candidatePoles({ article, accessories }: ArticleCandidate): readonly StockPole[] {
  const byKey =
    article.accessories.length === 0
      ? null
      : new Map<string, ArticleData>(accessories.map((a) => [articleKeyString(a), a]));
  const lookup: DeviceFunctionLookup = {
    assignmentsOfDevice: () => [
      {
        id: MainId,
        articleId: MainId,
        owner: { kind: 'device', id: CandidateDevice },
        sortIndex: 0,
        quantity: QuantityScale,
        quantityMode: 'fixed',
        purpose: 'part',
        variant: '',
      },
    ],
    article: () => ({ ...article, id: MainId }),
    findArticle: (key) => {
      const id = articleKeyString(key);
      const found = byKey?.get(id);
      return found === undefined ? undefined : { ...found, id };
    },
    hasOwnModel: () => false,
    activeVariant: '',
  };
  return resolveDeviceStock(lookup, CandidateDevice)?.poles ?? [];
}

export const suggestArticles: SuggestArticles = (required, candidates) => {
  if (required.length === 0) return [];
  const units = drawnUnits(required);
  const out: ArticleSuggestion[] = [];
  for (const candidate of candidates) {
    const { article } = candidate;
    if (article.functions === undefined) continue;
    const poles = candidatePoles(candidate);
    if (poles.length === 0) continue;
    const pool = new StockPool(poles);
    if (cover(pool, units).size > 0) continue;
    let surplusContacts = 0;
    const surplusOther = new Set<string>();
    for (const p of pool.free()) {
      if (p.contactKind !== null) surplusContacts++;
      else surplusOther.add(p.functionKey);
    }
    out.push({
      key: { manufacturer: article.manufacturer, orderNumber: article.orderNumber },
      surplusContacts,
      surplusOther: surplusOther.size,
      renamed: planNames(required, poles).rows.filter((r) => r.action === 'renamed').length,
    });
  }
  const natural = createNaturalCompare();
  return out.sort(
    (a, b) =>
      a.surplusContacts - b.surplusContacts ||
      a.surplusOther - b.surplusOther ||
      a.renamed - b.renamed ||
      natural(a.key.manufacturer, b.key.manufacturer) ||
      natural(a.key.orderNumber, b.key.orderNumber) ||
      compareStrings(articleKeyString(a.key), articleKeyString(b.key)),
  );
};
