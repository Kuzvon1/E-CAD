import type { Article } from '../contracts/articles';
import { articleKeyString } from '../articles/validateArticle';
import {
  CabinetMaterialPropertyKey,
  type CabinetMaterialProfile,
  type CabinetMaterialUsage,
  type ComputeCabinetMaterial,
  type FormatCabinetMaterialProfile,
  type ParseCabinetMaterialProfile,
} from '../contracts/cabinetMaterial';
import type { CabinetDuct, CabinetRail } from '../contracts/cabinet';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import { naturalCompareDesignation } from '../rules/deviceDesignation';

/**
 * Hutschienen und Kabelkanäle als Material (ADR 0078): Bedarf je Schrank und Profil, gezeichnete Längen ohne
 * Verschnitt. Der Artikel steht im Merkmal `CabinetMaterialPropertyKey` des Projektartikels.
 */

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const formatCabinetMaterialProfile: FormatCabinetMaterialProfile = (profile) =>
  profile.kind === 'rail'
    ? `rail:${String(profile.profileWidth)}`
    : `duct:${String(profile.faceWidth)}x${String(profile.depth)}`;

const ProfilePattern = /^(?:rail:([1-9]\d{0,8})|duct:([1-9]\d{0,8})x([1-9]\d{0,8}))$/;

export const parseCabinetMaterialProfile: ParseCabinetMaterialProfile = (value) => {
  const match = ProfilePattern.exec(value);
  if (match === null) return null;
  const [, rail, face, depth] = match;
  return rail === undefined
    ? { kind: 'duct', faceWidth: Number(face), depth: Number(depth) }
    : { kind: 'rail', profileWidth: Number(rail) };
};

/** Profil, für das ein Projektartikel gilt, oder `null`. */
export function cabinetMaterialProfileOf(
  article: Pick<Article, 'properties'>,
): CabinetMaterialProfile | null {
  const value = article.properties[CabinetMaterialPropertyKey];
  return value === undefined ? null : parseCabinetMaterialProfile(value);
}

/** Projektartikel je Profil (Schlüssel `formatCabinetMaterialProfile`), IDs aufsteigend. */
export function cabinetMaterialArticles(
  state: DocumentState,
): ReadonlyMap<string, readonly EntityId[]> {
  const out = new Map<string, EntityId[]>();
  for (const article of state.articles.values()) {
    const profile = cabinetMaterialProfileOf(article);
    if (profile === null) continue;
    const key = formatCabinetMaterialProfile(profile);
    const list = out.get(key);
    if (list === undefined) out.set(key, [article.id]);
    else list.push(article.id);
  }
  for (const list of out.values()) list.sort(cmp);
  return out;
}

export interface CabinetMaterialPart {
  readonly type: 'rail' | 'duct';
  readonly surfaceId: EntityId;
  readonly id: EntityId;
}

export interface CabinetMaterialDemand {
  readonly cabinetId: EntityId;
  readonly profile: CabinetMaterialProfile;
  /** Schienen bzw. Kanäle des Profils in diesem Schrank, in Reihenfolge der Flächen. */
  readonly parts: readonly CabinetMaterialPart[];
  readonly totalLength: number;
}

const dimensions = (p: CabinetMaterialProfile): readonly [number, number, number] =>
  p.kind === 'rail' ? [0, p.profileWidth, 0] : [1, p.faceWidth, p.depth];

/** Bedarf je Schrank und Profil, sortiert nach Schrankname, Schiene vor Kanal, Maßen. */
export function cabinetMaterialDemand(state: DocumentState): readonly CabinetMaterialDemand[] {
  const cabinets = [...state.cabinets.values()].sort(
    (a, b) => naturalCompareDesignation(a.name, b.name) || cmp(a.id, b.id),
  );
  return cabinets.flatMap((cabinet) => {
    const byProfile = new Map<
      string,
      { profile: CabinetMaterialProfile; parts: CabinetMaterialPart[]; totalLength: number }
    >();
    const add = (
      type: 'rail' | 'duct',
      part: CabinetRail | CabinetDuct,
      profile: CabinetMaterialProfile,
    ): void => {
      const key = formatCabinetMaterialProfile(profile);
      let demand = byProfile.get(key);
      if (demand === undefined) {
        demand = { profile, parts: [], totalLength: 0 };
        byProfile.set(key, demand);
      }
      demand.parts.push({ type, surfaceId: part.surfaceId, id: part.id });
      demand.totalLength += part.length;
    };
    for (const surfaceId of state.getCabinetSurfaceIds(cabinet.id)) {
      for (const id of state.getCabinetRailIds(surfaceId)) {
        const rail = state.cabinetRails.get(id);
        if (rail !== undefined) {
          add('rail', rail, { kind: 'rail', profileWidth: rail.profileWidth });
        }
      }
      for (const id of state.getCabinetDuctIds(surfaceId)) {
        const duct = state.cabinetDucts.get(id);
        if (duct !== undefined) {
          add('duct', duct, { kind: 'duct', faceWidth: duct.faceWidth, depth: duct.depth });
        }
      }
    }
    return [...byProfile.values()]
      .sort((a, b) => {
        const x = dimensions(a.profile);
        const y = dimensions(b.profile);
        return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
      })
      .map((d): CabinetMaterialDemand => ({ cabinetId: cabinet.id, ...d }));
  });
}

/** Länge in 1/100 mm als Menge in 1/1000 m (kaufmännisch gerundet). */
const metres = (length: number): number => Math.floor((length + 50) / 100);

export const computeCabinetMaterial: ComputeCabinetMaterial = (state) => {
  if (state.cabinets.size === 0) return [];
  const articles = cabinetMaterialArticles(state);
  return cabinetMaterialDemand(state).map((demand): CabinetMaterialUsage => {
    const articleId = articles.get(formatCabinetMaterialProfile(demand.profile))?.[0] ?? null;
    const article = articleId === null ? undefined : state.articles.get(articleId);
    const pieces = demand.parts.length;
    return {
      cabinetId: demand.cabinetId,
      locationNodeId: state.cabinets.get(demand.cabinetId)?.locationNodeId ?? null,
      profile: demand.profile,
      pieces,
      totalLength: demand.totalLength,
      articleId,
      quantity:
        article === undefined
          ? 0
          : article.unit === 'meter'
            ? metres(demand.totalLength)
            : pieces * 1000,
    };
  });
};

/** Projektartikel, die für ein vorhandenes Profil gelten, samt ihrem Zubehör: Sie werden gebraucht. */
export function usedCabinetMaterialArticles(state: DocumentState): ReadonlySet<EntityId> {
  const used = new Set<EntityId>();
  const marked = cabinetMaterialArticles(state);
  if (marked.size === 0) return used;
  const byKey = new Map<string, EntityId>();
  for (const a of state.articles.values()) byKey.set(articleKeyString(a), a.id);
  for (const demand of cabinetMaterialDemand(state)) {
    for (const id of marked.get(formatCabinetMaterialProfile(demand.profile)) ?? []) {
      used.add(id);
      const article = state.articles.get(id);
      for (const ref of article?.accessories ?? []) {
        const target = byKey.get(
          articleKeyString({
            manufacturer:
              ref.manufacturer === '' ? (article?.manufacturer ?? '') : ref.manufacturer,
            orderNumber: ref.orderNumber,
          }),
        );
        if (target !== undefined) used.add(target);
      }
    }
  }
  return used;
}
