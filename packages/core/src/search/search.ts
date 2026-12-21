import type { EntityChange } from '../contracts/changes';
import type { Command, DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import { DeviceLimits } from '../contracts/device';
import type { EntityId, Page } from '../contracts/document';
import { PageLimits, PropertyLimits, PageObjectLimits } from '../contracts/document';
import type {
  ProjectSearchHit,
  ProjectSearchQuery,
  ProjectSearchResult,
  SearchProject,
  SearchScope,
  CreateReplaceCommand,
} from '../contracts/search';
import { ReplaceableSearchScopes, SearchLimits } from '../contracts/search';
import { TerminalLimits } from '../contracts/terminals';
import { createStateDesignationFormatter } from '../symbols/textValues';
import { getOrderedPages } from '../titleblock/pageOrder';
import { failResult } from '../commands/helpers';
import { ok } from '../result';

/**
 * Suchen/Ersetzen über das Projekt (FEATURES P1, contracts/search.ts). Rein, ohne regulären Ausdruck:
 * Treffer sind Teilstrings (optional Groß/Klein unterscheidend, optional an Wortgrenzen), nicht überlappend
 * von links nach rechts.
 */

/** Trefferposition mit der Änderungsvorschrift für das Ersetzen (nicht Teil des öffentlichen Treffers). */
interface Located {
  readonly hit: ProjectSearchHit;
  /** Zusätzlicher Zustand: Änderung der Entität, wenn das Feld den neuen Wert erhält; `null` = nicht ersetzbar. */
  readonly rewrite: ((value: string) => EntityChange) | null;
  /** Längengrenze des Feldes (UTF-16-Einheiten). */
  readonly maxLength: number;
  /** Ersetzt nichts Leeres (Textobjekt-Inhalt darf nicht leer werden). */
  readonly nonEmpty: boolean;
}

const WordChar = /[\p{L}\p{N}_]/u;

const replaceableScopes: ReadonlySet<SearchScope> = new Set(ReplaceableSearchScopes);

/** Längentreue Kleinschreibung (Index im Ergebnis = Index im Original). */
function fold(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  let out = '';
  for (const c of text) {
    const l = c.toLowerCase();
    out += l.length === c.length ? l : c;
  }
  return out;
}

function isWordBoundary(text: string, start: number, length: number): boolean {
  const before = start > 0 ? (text[start - 1] ?? '') : '';
  const after = start + length < text.length ? (text[start + length] ?? '') : '';
  const first = text[start] ?? '';
  const last = text[start + length - 1] ?? '';
  // Gleich-Wortzeichen an der Grenze → mitten im Wort; Sonderzeichen am Rand des Suchtexts sind erlaubt.
  if (before !== '' && WordChar.test(before) && WordChar.test(first)) return false;
  if (after !== '' && WordChar.test(after) && WordChar.test(last)) return false;
  return true;
}

/** Alle (nicht überlappenden) Trefferanfänge in `text`. */
export function findMatches(
  text: string,
  needle: string,
  matchCase: boolean,
  wholeWord: boolean,
): number[] {
  const n = needle.length;
  if (n === 0 || text.length < n) return [];
  const hay = matchCase ? text : fold(text);
  const out: number[] = [];
  let from = 0;
  for (;;) {
    const i = hay.indexOf(needle, from);
    if (i < 0) break;
    if (!wholeWord || isWordBoundary(text, i, n)) {
      out.push(i);
      from = i + n;
    } else {
      from = i + 1;
    }
  }
  return out;
}

/** Merkt „abgebrochen“ je Ergebnisliste, ohne die Liste zu verändern. */
const truncatedFlag = new WeakMap<readonly Located[], boolean>();

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function collect(state: DocumentState, query: ProjectSearchQuery): Located[] {
  const text = query.text;
  if (text.length < 1 || text.length > SearchLimits.queryMaxLength) return [];
  const needle = query.matchCase ? text : fold(text);
  const scopes = new Set(query.scopes);
  const pageFilter = query.pageIds === undefined ? null : new Set(query.pageIds);
  const pages = getOrderedPages(state);
  const rank = new Map<EntityId, number>();
  pages.forEach((p, i) => rank.set(p.id, i));
  const found: Located[] = [];
  let truncated = false;

  const add = (
    scope: SearchScope,
    entityKind: ProjectSearchHit['entityKind'],
    entityId: EntityId,
    field: string,
    value: string,
    pageId: EntityId | null,
    objectId: EntityId | null,
    maxLength: number,
    rewrite: ((value: string) => EntityChange) | null,
    nonEmpty = false,
  ): void => {
    for (const start of findMatches(value, needle, query.matchCase, query.wholeWord)) {
      if (found.length >= SearchLimits.maxHits) {
        truncated = true;
        return;
      }
      const replaceable = rewrite !== null && replaceableScopes.has(scope);
      found.push({
        hit: {
          key: `${scope}|${entityKind}|${entityId}|${field}|${String(start)}`,
          scope,
          entityKind,
          entityId,
          field,
          pageId,
          objectId,
          value,
          matchStart: start,
          matchLength: needle.length,
          replaceable,
        },
        rewrite: replaceable ? rewrite : null,
        maxLength,
        nonEmpty,
      });
    }
  };
  const full = (): boolean => truncated || found.length >= SearchLimits.maxHits;
  const pageAllowed = (pageId: EntityId): boolean => pageFilter === null || pageFilter.has(pageId);

  // Darstellung eines Betriebsmittels: erste (nach Seitenrang) innerhalb des Seitenfilters.
  const representation = (
    deviceId: EntityId,
  ): { pageId: EntityId | null; objectId: EntityId | null } | null => {
    let best: { pageId: EntityId; objectId: EntityId; rank: number } | null = null;
    for (const objectId of state.getDeviceObjectIds(deviceId)) {
      const o = state.pageObjects.get(objectId);
      if (o === undefined || !pageAllowed(o.pageId)) continue;
      const r = rank.get(o.pageId) ?? Number.MAX_SAFE_INTEGER;
      if (best === null || r < best.rank || (r === best.rank && cmp(objectId, best.objectId) < 0))
        best = { pageId: o.pageId, objectId, rank: r };
    }
    if (best !== null) return best;
    return pageFilter === null ? { pageId: null, objectId: null } : null;
  };

  const deviceChange = (d: Device, after: Device): EntityChange => ({
    kind: 'device',
    id: d.id,
    before: d,
    after,
  });

  const wantsDevice =
    scopes.has('deviceDesignation') ||
    scopes.has('deviceDescription') ||
    scopes.has('deviceProperty');
  if (wantsDevice) {
    const format = scopes.has('deviceDesignation') ? createStateDesignationFormatter(state) : null;
    const devices = [...state.devices.values()].sort((a, b) => cmp(a.id, b.id));
    for (const d of devices) {
      if (full()) break;
      const designation = format === null ? '' : format(d, { mode: 'full' });
      const hasDesignation = format !== null && designation !== '';
      const mayMatch =
        hasDesignation ||
        (scopes.has('deviceDescription') && d.description !== '') ||
        (scopes.has('deviceProperty') && Object.keys(d.properties).length > 0);
      if (!mayMatch) continue;
      const rep = representation(d.id);
      if (rep === null) continue;
      if (hasDesignation)
        add(
          'deviceDesignation',
          'device',
          d.id,
          'designation',
          designation,
          rep.pageId,
          rep.objectId,
          0,
          null,
        );
      if (scopes.has('deviceDescription'))
        add(
          'deviceDescription',
          'device',
          d.id,
          'description',
          d.description,
          rep.pageId,
          rep.objectId,
          DeviceLimits.descriptionMaxLength,
          (v) => deviceChange(d, { ...d, description: v }),
        );
      if (scopes.has('deviceProperty')) {
        for (const key of Object.keys(d.properties).sort(cmp)) {
          add(
            'deviceProperty',
            'device',
            d.id,
            `properties.${key}`,
            d.properties[key] ?? '',
            rep.pageId,
            rep.objectId,
            DeviceLimits.propertyValueMaxLength,
            (v) => deviceChange(d, { ...d, properties: { ...d.properties, [key]: v } }),
          );
        }
      }
    }
  }

  if (scopes.has('pageTitle') || scopes.has('pageField')) {
    for (const p of pages) {
      if (full()) break;
      if (!pageAllowed(p.id)) continue;
      const pageChange = (after: Page): EntityChange => ({
        kind: 'page',
        id: p.id,
        before: p,
        after,
      });
      if (scopes.has('pageTitle'))
        add(
          'pageTitle',
          'page',
          p.id,
          'title',
          p.title,
          p.id,
          null,
          PageLimits.titleMaxLength,
          (v) => pageChange({ ...p, title: v }),
        );
      if (scopes.has('pageField')) {
        for (const key of Object.keys(p.fieldValues).sort(cmp)) {
          add(
            'pageField',
            'page',
            p.id,
            `fieldValues.${key}`,
            p.fieldValues[key] ?? '',
            p.id,
            null,
            PageLimits.fieldValueMaxLength,
            (v) => pageChange({ ...p, fieldValues: { ...p.fieldValues, [key]: v } }),
          );
        }
      }
    }
  }

  if (scopes.has('text') || scopes.has('wireNumber')) {
    for (const p of pages) {
      if (full()) break;
      if (!pageAllowed(p.id)) continue;
      for (const id of state.getPageObjectIds(p.id)) {
        const o = state.pageObjects.get(id);
        if (o === undefined) continue;
        if (o.kind === 'text' && scopes.has('text')) {
          const locked = state.layers.get(o.layerId)?.locked === true;
          add(
            'text',
            'pageObject',
            o.id,
            'content',
            o.content,
            o.pageId,
            o.id,
            PageObjectLimits.maxTextLength,
            locked
              ? null
              : (v) => ({ kind: 'pageObject', id: o.id, before: o, after: { ...o, content: v } }),
            true,
          );
        } else if (o.kind === 'wire' && scopes.has('wireNumber')) {
          add(
            'wireNumber',
            'pageObject',
            o.id,
            'attributes.number',
            o.attributes.number,
            o.pageId,
            o.id,
            0,
            null,
          );
        }
      }
    }
  }

  if (scopes.has('stripEntry')) {
    const entries = [...state.stripEntries.values()].sort((a, b) => cmp(a.id, b.id));
    for (const e of entries) {
      if (full()) break;
      let pageId: EntityId | null = null;
      let objectId: EntityId | null = null;
      let best = Number.MAX_SAFE_INTEGER;
      for (const u of state.getStripEntryUsage(e.id)) {
        const o = state.pageObjects.get(u.objectId);
        if (o === undefined || !pageAllowed(o.pageId)) continue;
        const r = rank.get(o.pageId) ?? Number.MAX_SAFE_INTEGER - 1;
        if (pageId === null || r < best || (r === best && cmp(o.id, objectId ?? '') < 0)) {
          pageId = o.pageId;
          objectId = o.id;
          best = r;
        }
      }
      if (pageFilter !== null && pageId === null) continue;
      if (e.kind === 'accessory') {
        add('stripEntry', 'stripEntry', e.id, 'label', e.label, pageId, objectId, 0, null);
      } else {
        add('stripEntry', 'stripEntry', e.id, 'name', e.name, pageId, objectId, 0, null);
        add(
          'stripEntry',
          'stripEntry',
          e.id,
          'description',
          e.description,
          pageId,
          objectId,
          TerminalLimits.descriptionMaxLength,
          (v) => ({ kind: 'stripEntry', id: e.id, before: e, after: { ...e, description: v } }),
        );
      }
    }
  }

  // Ohne Seitenbezug: bei Seitenfilter nicht Teil der Suche.
  if (pageFilter === null) {
    if (scopes.has('cableCore')) {
      const cores = [...state.cableCores.values()].sort((a, b) => cmp(a.id, b.id));
      for (const c of cores) {
        if (full()) break;
        add('cableCore', 'cableCore', c.id, 'designation', c.designation, null, null, 0, null);
      }
    }
    if (scopes.has('article')) {
      const articles = [...state.articles.values()].sort((a, b) => cmp(a.id, b.id));
      for (const a of articles) {
        if (full()) break;
        for (const [field, value] of [
          ['manufacturer', a.manufacturer],
          ['orderNumber', a.orderNumber],
          ['typeDesignation', a.typeDesignation],
          ['description', a.description],
        ] as const)
          add('article', 'article', a.id, field, value, null, null, 0, null);
      }
    }
    if (scopes.has('projectProperty')) {
      const props = [...state.properties.values()].sort((a, b) => cmp(a.key, b.key));
      for (const p of props) {
        if (full()) break;
        add(
          'projectProperty',
          'property',
          p.key,
          'value',
          p.value,
          null,
          null,
          PropertyLimits.valueMaxLength,
          (v) => ({ kind: 'property', id: p.key, before: p, after: { key: p.key, value: v } }),
        );
      }
    }
  }

  found.sort((x, y) => {
    const a = x.hit;
    const b = y.hit;
    const ra =
      a.pageId === null ? Number.MAX_SAFE_INTEGER : (rank.get(a.pageId) ?? Number.MAX_SAFE_INTEGER);
    const rb =
      b.pageId === null ? Number.MAX_SAFE_INTEGER : (rank.get(b.pageId) ?? Number.MAX_SAFE_INTEGER);
    return (
      ra - rb ||
      cmp(a.scope, b.scope) ||
      cmp(a.entityId, b.entityId) ||
      cmp(a.field, b.field) ||
      a.matchStart - b.matchStart
    );
  });
  truncatedFlag.set(found, truncated);
  return found;
}

/** Contract `SearchProject`. Rein; Ergebnis nach (Seitenreihenfolge, Bereich, Entität, Feld, Beginn) sortiert. */
export const searchProject: SearchProject = (state, query): ProjectSearchResult => {
  const found = collect(state, query);
  return { hits: found.map((f) => f.hit), truncated: truncatedFlag.get(found) === true };
};

/**
 * Contract `CreateReplaceCommand`. Die Treffer werden gegen den aktuellen Zustand neu gesucht; nur Schlüssel,
 * die dort (noch) als ersetzbarer Treffer vorkommen, werden ersetzt – geänderte Felder werden übersprungen.
 * Alle Änderungen sind ein ChangeSet. Überlange Ergebnisse → `INVALID_DOCUMENT_CHANGE` (`tooLong`), leerer
 * Textinhalt → `emptyValue`.
 */
export const createReplaceCommand: CreateReplaceCommand = (
  query,
  hitKeys,
  replacement,
): Command => ({
  labelKey: 'commands.replaceInProject',
  prepare({ state }) {
    const wanted = new Set(hitKeys);
    if (wanted.size === 0) return ok({ changes: [] });
    // Eine Entität kann mehrere Felder ändern (Gerät: Beschreibung und Eigenschaften) → je Entität zusammenführen.
    const byField = new Map<string, Located[]>();
    for (const f of collect(state, query)) {
      if (!f.hit.replaceable || !wanted.has(f.hit.key)) continue;
      const k = `${f.hit.entityKind}|${f.hit.entityId}|${f.hit.field}`;
      const list = byField.get(k);
      if (list === undefined) byField.set(k, [f]);
      else list.push(f);
    }
    const merged = new Map<string, EntityChange>();
    for (const list of byField.values()) {
      const first = list[0];
      if (first === undefined || first.rewrite === null) continue;
      let value = first.hit.value;
      // Von hinten nach vorn, damit die Positionen vorderer Treffer gültig bleiben.
      for (const f of [...list].sort((a, b) => b.hit.matchStart - a.hit.matchStart)) {
        value =
          value.slice(0, f.hit.matchStart) +
          replacement +
          value.slice(f.hit.matchStart + f.hit.matchLength);
      }
      if (first.nonEmpty && value === '')
        return failResult('emptyValue', { field: first.hit.field });
      if (first.maxLength > 0 && value.length > first.maxLength)
        return failResult('tooLong', { field: first.hit.field, max: first.maxLength });
      const change = first.rewrite(value);
      const key = `${change.kind}|${change.id}`;
      const prev = merged.get(key);
      if (prev === undefined) merged.set(key, change);
      else merged.set(key, mergeChange(prev, change, first.hit.field, value));
    }
    return ok({ changes: [...merged.values()] });
  },
});

/**
 * Zwei Änderungen derselben Entität (verschiedene Felder): das zweite Feld wird in den Nachher-Zustand der
 * ersten übernommen. Betrifft Betriebsmittel (Beschreibung + Eigenschaften) und Seiten (Titel + Felder).
 */
function mergeChange(
  prev: EntityChange,
  next: EntityChange,
  field: string,
  value: string,
): EntityChange {
  if (
    prev.kind === 'device' &&
    next.kind === 'device' &&
    prev.after !== null &&
    next.after !== null
  ) {
    if (field === 'description') return { ...prev, after: { ...prev.after, description: value } };
    if (field.startsWith('properties.')) {
      const key = field.slice('properties.'.length);
      return {
        ...prev,
        after: { ...prev.after, properties: { ...prev.after.properties, [key]: value } },
      };
    }
  }
  if (prev.kind === 'page' && next.kind === 'page' && prev.after !== null && next.after !== null) {
    if (field === 'title') return { ...prev, after: { ...prev.after, title: value } };
    if (field.startsWith('fieldValues.')) {
      const key = field.slice('fieldValues.'.length);
      return {
        ...prev,
        after: { ...prev.after, fieldValues: { ...prev.after.fieldValues, [key]: value } },
      };
    }
  }
  return next;
}
