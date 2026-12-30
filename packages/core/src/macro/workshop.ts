/**
 * Makro-Werkstatt (M15, ADR 0098): Das Makro wird zu einem eigenen Dokument mit einer Seite, Marken, IDs und
 * Bindungen bleiben. Speichern baut aus dem Dokument wieder ein Makro; ohne Änderung ist es dasselbe.
 */
import type { DocumentState } from '../contracts/commands';
import {
  PageFormats,
  type DocumentSnapshot,
  type EntityId,
  type PageFormatId,
  type PageObject,
} from '../contracts/document';
import type { ClipboardPayload } from '../contracts/editing';
import type { EcadResult } from '../contracts/errors';
import type { ImageAsset } from '../contracts/images';
import {
  MacroFormat,
  type Macro,
  type MacroBinding,
  type MacroNotice,
  type MacroPlaceholder,
} from '../contracts/macro';
import type {
  MacroWorkshop,
  OpenMacroWorkshop,
  UpdateMacroDetails,
} from '../contracts/userLibraries';
import { clipboardBox, copyToClipboard } from '../commands/clipboard';
import { failResult, roundDeep } from '../commands/helpers';
import { fromEmbeddedImages } from '../images/files';
import { collectImageRefs } from '../images/refs';
import { canonicalEquals } from '../model/canonical';
import { createDocumentState } from '../model/state';
import { err, ok } from '../result';
import { embedMacroImages, uniqueCodes, withoutProjectBinding } from './create';
import { macroSnapshot } from './document';
import { findMarkers, macroError } from './placeholders';
import { validateMacroFile } from './validate';

/** Ergebnis von `closeMacroWorkshop`: `CloseMacroWorkshop` des Contracts mit zwei Zusatzangaben. */
export interface MacroWorkshopResult {
  readonly macro: Macro;
  readonly notices: readonly MacroNotice[];
  /** Bindungen, deren Leitung oder Artikelzuordnung nicht mehr da ist, je Platzhalter. */
  readonly removedBindings: readonly { readonly key: string; readonly count: number }[];
  /** Platzhalter, deren Vorgabewert der geänderten Leitung bzw. Zuordnung gefolgt ist. */
  readonly updatedDefaults: readonly string[];
}

function boxMin(state: DocumentState, pageId: EntityId): { x: number; y: number } {
  let x = Infinity;
  let y = Infinity;
  for (const id of state.getPageObjectIds(pageId)) {
    const o = state.pageObjects.get(id);
    if (o === undefined) continue;
    const box = clipboardBox(state, o);
    x = Math.min(x, box.minX);
    y = Math.min(y, box.minY);
  }
  return { x, y };
}

/** Kleinstes Blatt ab A3, das den Inhalt fasst. */
function formatFor(state: DocumentState, pageId: EntityId): PageFormatId {
  let width = 0;
  let height = 0;
  for (const id of state.getPageObjectIds(pageId)) {
    const o = state.pageObjects.get(id);
    if (o === undefined) continue;
    const box = clipboardBox(state, o);
    width = Math.max(width, box.maxX);
    height = Math.max(height, box.maxY);
  }
  const formats: readonly PageFormatId[] = ['A3', 'A2', 'A1'];
  return (
    formats.find((f) => PageFormats[f].height >= width && PageFormats[f].width >= height) ?? 'A0'
  );
}

export const openMacroWorkshop: OpenMacroWorkshop = (macro) => {
  const pageId = macro.content.objects[0]?.pageId ?? '';
  const snapshot = macroSnapshot(macro.content, macro.discipline, pageId);
  const loaded = createDocumentState(snapshot);
  if (!loaded.ok) return err(macroError('macroInvalid', { field: 'macro.content' }));
  const format = formatFor(loaded.value, pageId);
  return ok({
    pageId,
    snapshot: { ...snapshot, pages: snapshot.pages.map((p) => ({ ...p, format })) },
    retained: { source: macro, images: macro.content.images ?? [] },
  });
};

type ListKey =
  | 'devices'
  | 'projectSymbols'
  | 'potentials'
  | 'terminalStrips'
  | 'stripEntries'
  | 'terminalBridges'
  | 'terminalTypes'
  | 'cables'
  | 'cableCores'
  | 'cableTypes'
  | 'articles'
  | 'articleAssignments';

type Entity<K extends ListKey> = NonNullable<ClipboardPayload[K]>[number];
type Lists = { [K in ListKey]: Entity<K>[] };

function stateMaps(state: DocumentState): { [K in ListKey]: ReadonlyMap<EntityId, Entity<K>> } {
  return {
    devices: state.devices,
    projectSymbols: state.projectSymbols,
    potentials: state.potentials,
    terminalStrips: state.terminalStrips,
    stripEntries: state.stripEntries,
    terminalBridges: state.terminalBridges,
    terminalTypes: state.terminalTypes,
    cables: state.cables,
    cableCores: state.cableCores,
    cableTypes: state.cableTypes,
    articles: state.articles,
    articleAssignments: state.articleAssignments,
  };
}

interface Sources {
  readonly macro: Macro;
  readonly initial: DocumentState;
  readonly current: DocumentState;
  readonly before: ClipboardPayload;
  readonly after: ClipboardPayload;
}

/**
 * Was ins Makro kommt: alles, was die Objekte jetzt brauchen, und was die Seite schon beim Öffnen nicht zeigte
 * (z. B. ein Kabel ohne Linie). Reihenfolge wie in der Ausgangsfassung, Neues dahinter; Unverändertes bleibt
 * dasselbe Objekt.
 */
function collect<K extends ListKey>(s: Sources, key: K): Entity<K>[] {
  const original = (s.macro.content[key] ?? []) as readonly Entity<K>[];
  const current = stateMaps(s.current)[key];
  const initial = stateMaps(s.initial)[key];
  const now = new Set(((s.after[key] ?? []) as readonly Entity<K>[]).map((e) => e.id));
  const then = new Set(((s.before[key] ?? []) as readonly Entity<K>[]).map((e) => e.id));
  const out: Entity<K>[] = [];
  const known = new Set<EntityId>();
  for (const e of original) {
    known.add(e.id);
    const value = current.get(e.id);
    if (value === undefined || !(now.has(e.id) || !then.has(e.id))) continue;
    out.push(canonicalEquals(value, initial.get(e.id)) ? e : value);
  }
  for (const id of now) {
    const value = current.get(id);
    if (!known.has(id) && value !== undefined) out.push(value);
  }
  return out;
}

/** Entfernt, was auf Weggefallenes verweist. */
function closeReferences(lists: Lists): Lists {
  const ids = (list: readonly { readonly id: EntityId }[]): Set<EntityId> =>
    new Set(list.map((e) => e.id));
  const devices = ids(lists.devices);
  const terminalStrips = lists.terminalStrips.filter((s) => devices.has(s.deviceId));
  const strips = ids(terminalStrips);
  const stripEntries = lists.stripEntries.filter((e) => strips.has(e.stripId));
  const entries = ids(stripEntries);
  const terminalBridges = lists.terminalBridges.flatMap((b) => {
    const entryIds = b.entryIds.filter((id) => entries.has(id));
    if (!strips.has(b.stripId) || entryIds.length < 2) return [];
    return [entryIds.length === b.entryIds.length ? b : { ...b, entryIds }];
  });
  const cables = lists.cables.filter((c) => devices.has(c.deviceId));
  const cableIds = ids(cables);
  const cableCores = lists.cableCores.filter((c) => cableIds.has(c.cableId));
  const owners = {
    device: devices,
    stripEntry: entries,
    terminalBridge: ids(terminalBridges),
    terminalType: ids(lists.terminalTypes),
    cableType: ids(lists.cableTypes),
  };
  const articleAssignments = lists.articleAssignments.filter((a) =>
    owners[a.owner.kind].has(a.owner.id),
  );
  return {
    ...lists,
    terminalStrips,
    stripEntries,
    terminalBridges,
    cables,
    cableCores,
    articleAssignments,
  };
}

/** Artikel, die ein Platzhalter oder Wertesatz nennt, bleiben in der Datei. */
function referencedArticles(macro: Macro): Set<EntityId> {
  const keys = macro.placeholders.filter((p) => p.kind === 'article');
  return new Set(
    keys.flatMap((p) => [p.defaultValue, ...macro.valueSets.flatMap((v) => v.values[p.key] ?? [])]),
  );
}

function boundValue(
  binding: MacroBinding,
  content: { wires: ReadonlyMap<EntityId, PageObject>; assignments: Lists['articleAssignments'] },
): string | null {
  if (binding.field === 'articleAssignment.article') {
    return content.assignments.find((a) => a.id === binding.assignmentId)?.articleId ?? null;
  }
  const o = content.wires.get(binding.objectId);
  if (o?.kind !== 'wire') return null;
  const value = binding.field === 'wire.color' ? o.attributes.color : o.attributes.crossSection;
  return value === null ? '' : String(value);
}

/**
 * Bindungen auf Weggefallenes entfallen. Haben alle gebundenen Stellen denselben neuen Wert, folgt der
 * Vorgabewert: Sonst überschriebe er beim Einfügen, was in der Werkstatt geändert wurde.
 */
function updatePlaceholders(
  macro: Macro,
  objects: readonly PageObject[],
  assignments: Lists['articleAssignments'],
): Pick<MacroWorkshopResult, 'removedBindings' | 'updatedDefaults'> & {
  placeholders: readonly MacroPlaceholder[];
} {
  const wiresOf = (list: readonly PageObject[]): Map<EntityId, PageObject> =>
    new Map(list.filter((o) => o.kind === 'wire').map((o) => [o.id, o] as const));
  const now = { wires: wiresOf(objects), assignments };
  const then = {
    wires: wiresOf(macro.content.objects),
    assignments: [...(macro.content.articleAssignments ?? [])],
  };
  const removedBindings: { key: string; count: number }[] = [];
  const updatedDefaults: string[] = [];
  const placeholders = macro.placeholders.map((p) => {
    if (p.bindings.length === 0) return p;
    const bindings = p.bindings.filter((b) => boundValue(b, now) !== null);
    const count = p.bindings.length - bindings.length;
    if (count > 0) removedBindings.push({ key: p.key, count });
    const values = new Set(bindings.map((b) => boundValue(b, now) ?? ''));
    const changed = bindings.some((b) => boundValue(b, now) !== boundValue(b, then));
    const value = values.size === 1 ? [...values][0] : undefined;
    const follow = changed && value !== undefined && value !== p.defaultValue;
    if (follow) updatedDefaults.push(p.key);
    if (count === 0 && !follow) return p;
    return { ...p, bindings, ...(follow ? { defaultValue: value } : {}) };
  });
  return { placeholders, removedBindings, updatedDefaults };
}

/**
 * Baut aus dem Werkstatt-Dokument das Makro (gleiche ID); die Werkstatt bleibt dabei offen und unverändert,
 * deshalb auch für Zwischenstände. `images`: Daten der in der Werkstatt neu eingesetzten Bilder. Leere Seite →
 * `macroEmpty`; eine Marke ohne Platzhalter → `macroUnknownPlaceholder`.
 */
export function closeMacroWorkshop(
  workshop: MacroWorkshop,
  state: DocumentState,
  options: { readonly images?: readonly ImageAsset[] | undefined } = {},
): EcadResult<MacroWorkshopResult> {
  const { pageId } = workshop;
  const macro = workshop.retained.source;
  const loaded = createDocumentState(workshop.snapshot);
  if (!loaded.ok) return err(macroError('macroInvalid', { field: 'macro.content' }));
  const initial = loaded.value;
  const ids = state
    .getPageObjectIds(pageId)
    .filter((id) => state.pageObjects.get(id)?.kind !== 'cabinetView');
  if (ids.length === 0) return failResult('macroEmpty');
  const before = copyToClipboard(initial, initial.getPageObjectIds(pageId), '', {
    wireCables: true,
  });
  const after = copyToClipboard(state, ids, '', { wireCables: true });
  const sources: Sources = { macro, initial, current: state, before, after };

  // Objekte: Reihenfolge wie in der Ausgangsfassung, Neues in Zeichenreihenfolge dahinter.
  const present = new Set(ids);
  const known = new Set(macro.content.objects.map((o) => o.id));
  const changed = new Set<EntityId>();
  const object = (id: EntityId): PageObject[] => {
    const value = state.pageObjects.get(id);
    if (value === undefined) return [];
    changed.add(id);
    return [withoutProjectBinding(value)];
  };
  const objects = [
    ...macro.content.objects.flatMap((o) => {
      if (!present.has(o.id)) return [];
      return canonicalEquals(state.pageObjects.get(o.id), initial.pageObjects.get(o.id))
        ? [o]
        : object(o.id);
    }),
    ...after.objects.flatMap((o) => (known.has(o.id) ? [] : object(o.id))),
  ];

  const lists: Lists = {
    devices: collect(sources, 'devices'),
    projectSymbols: collect(sources, 'projectSymbols'),
    potentials: collect(sources, 'potentials'),
    terminalStrips: collect(sources, 'terminalStrips'),
    stripEntries: collect(sources, 'stripEntries'),
    terminalBridges: collect(sources, 'terminalBridges'),
    terminalTypes: collect(sources, 'terminalTypes'),
    cables: collect(sources, 'cables'),
    cableCores: collect(sources, 'cableCores'),
    cableTypes: collect(sources, 'cableTypes'),
    articles: collect(sources, 'articles'),
    articleAssignments: collect(sources, 'articleAssignments'),
  };
  // Neue und geänderte Betriebsmittel: ohne Projektstruktur, Kennzeichen eindeutig.
  const originalDevices = new Set<unknown>(macro.content.devices);
  const kept = lists.devices.filter((d) => originalDevices.has(d));
  const renamed = new Map(
    uniqueCodes(
      lists.devices.filter((d) => !originalDevices.has(d)),
      kept.map((d) => d.productCode),
    ).map((d) => [d.id, d] as const),
  );
  lists.devices = lists.devices.map((d) => renamed.get(d.id) ?? d);
  for (const id of referencedArticles(macro)) {
    if (lists.articles.some((a) => a.id === id)) continue;
    const article = state.articles.get(id) ?? macro.content.articles?.find((a) => a.id === id);
    if (article !== undefined) lists.articles.push(article);
  }
  const closed = closeReferences(lists);

  const optional = Object.fromEntries(
    (Object.keys(closed) as ListKey[])
      .filter(
        (key) =>
          key === 'devices' ||
          key === 'projectSymbols' ||
          closed[key].length > 0 ||
          macro.content[key] !== undefined ||
          (after[key] !== undefined && before[key] === undefined),
      )
      .map((key) => [key, closed[key]] as const),
  );

  // Bilder: unveränderte Verweise behalten die Angaben der Datei.
  const hashes = (list: readonly PageObject[]): string =>
    collectImageRefs({ pageObjects: list, titleBlockTemplates: [] })
      .map((r) => r.hash)
      .join(' ');
  let images = macro.content.images;
  if (hashes(objects) !== hashes(macro.content.objects)) {
    const built = embedMacroImages(objects, [
      ...fromEmbeddedImages(workshop.retained.images),
      ...(options.images ?? []),
    ]);
    if (!Array.isArray(built)) return err(built);
    images = built.length === 0 ? undefined : built;
  }

  const minThen = boxMin(initial, pageId);
  const minNow = boxMin(state, pageId);
  const anchor = roundDeep({
    x: macro.content.anchor.x + minNow.x - minThen.x,
    y: macro.content.anchor.y + minNow.y - minThen.y,
  });

  const { images: _old, ...rest } = macro.content;
  const content: ClipboardPayload = {
    ...rest,
    ...optional,
    anchor,
    objects,
    ...(images === undefined ? {} : { images }),
  };
  const bindings = updatePlaceholders(macro, objects, closed.articleAssignments);
  const next: Macro = { ...macro, placeholders: bindings.placeholders, content };
  const checked = validateMacroFile(
    { format: MacroFormat.id, formatVersion: MacroFormat.version, macro: next },
    { unknownFields: 'reject' },
  );
  if (!checked.ok) return err(checked.error);
  return ok({
    macro: next,
    notices: unusedPlaceholders(next),
    removedBindings: bindings.removedBindings,
    updatedDefaults: bindings.updatedDefaults,
  });
}

function unusedPlaceholders(macro: Macro): MacroNotice[] {
  const markers = findMarkers(macro.content);
  return macro.placeholders
    .filter((p) => (p.kind === 'text' ? !markers.has(p.key) : p.bindings.length === 0))
    .map((p) => ({ code: 'placeholderUnused', key: p.key }));
}

/**
 * „Angaben ändern“ ohne Werkstatt (ADR 0098): neue Fassung mit gleicher ID und gleicher Zeichnung, geprüft wie
 * eine Datei. Wertesätze verlieren die Werte entfernter Platzhalter. Ein entfernter Textplatzhalter, dessen Marke
 * noch im Inhalt steht → `macroUnknownPlaceholder`.
 */
export const updateMacroDetails: UpdateMacroDetails = (macro, patch) => {
  const merged: Macro = { ...macro, ...patch };
  const keys = new Set(merged.placeholders.map((p) => p.key));
  const removed = new Set(macro.placeholders.map((p) => p.key).filter((k) => !keys.has(k)));
  const next: Macro =
    removed.size === 0
      ? merged
      : {
          ...merged,
          valueSets: merged.valueSets.map((set) => ({
            ...set,
            values: Object.fromEntries(
              Object.entries(set.values).filter(([key]) => !removed.has(key)),
            ),
          })),
        };
  const checked = validateMacroFile(
    { format: MacroFormat.id, formatVersion: MacroFormat.version, macro: next },
    { unknownFields: 'reject' },
  );
  return checked.ok ? ok(next) : err(checked.error);
};
