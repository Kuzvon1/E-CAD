import type { EntityChange } from '../contracts/changes';
import type { Command } from '../contracts/commands';
import type {
  EntityId,
  Page,
  PageFormatId,
  PageKind,
  PageObject,
  PageOrientation,
} from '../contracts/document';
import type { WireEnd } from '../contracts/wiring';
import { ok } from '../result';
import { getWireEndPosition } from '../wiring/anchors';
import { ChangeBuilder } from './builder';
import { numberNewContacts } from './deviceSupport';
import { hasPageNumber, lookupPage, nextPageNumber, pageObjectChange, roundDeep } from './helpers';
import { withoutChannels } from './plcSupport';
import { assignmentsOnNewEntries, withAssignments, withoutCore } from './stripSupport';

export interface NewPageOptions {
  readonly kind?: PageKind;
  readonly functionNodeId?: EntityId | null;
  readonly locationNodeId?: EntityId | null;
  /** Fehlt → nächste freie Nummer je (Funktion, Ort). */
  readonly number?: number;
  readonly title?: string;
  /** Fehlen Format/Ausrichtung/Vorlage → Vorgaben aus den Projekteinstellungen. */
  readonly format?: PageFormatId;
  readonly orientation?: PageOrientation;
  readonly templateId?: EntityId | null;
  readonly gridSize?: number | null;
  readonly fieldValues?: Readonly<Record<string, string>>;
}

export function createPage(options: NewPageOptions = {}): Command {
  return {
    labelKey: 'commands.createPage',
    prepare({ state, generateId }) {
      const fn = options.functionNodeId ?? null;
      const loc = options.locationNodeId ?? null;
      const s = state.settings;
      const page: Page = {
        id: generateId(),
        kind: options.kind ?? 'schematic',
        functionNodeId: fn,
        locationNodeId: loc,
        number: options.number ?? nextPageNumber(state, fn, loc),
        title: options.title ?? '',
        format: options.format ?? s.defaultPageFormat,
        orientation: options.orientation ?? s.defaultPageOrientation,
        templateId: options.templateId === undefined ? s.defaultTemplateId : options.templateId,
        gridSize: options.gridSize === undefined ? null : roundDeep(options.gridSize),
        fieldValues: options.fieldValues ?? {},
      };
      return ok({ changes: [{ kind: 'page', id: page.id, before: null, after: page }] });
    },
  };
}

export type PagePatch = Partial<Omit<Page, 'id'>>;

/**
 * Ändert Seiteneigenschaften. Wechselt die Seite Funktion/Ort ohne neue Nummer und kollidiert die
 * Nummer, bekommt sie die nächste freie Nummer der Zielstruktur.
 */
export function updatePage(pageId: EntityId, patch: PagePatch): Command {
  return {
    labelKey: 'commands.updatePage',
    prepare({ state }) {
      const r = lookupPage(state, pageId);
      if (!r.ok) return r;
      const p = roundDeep(patch);
      const merged: Page = { ...r.value, ...p, id: r.value.id };
      let after = merged;
      const structureChanged =
        merged.functionNodeId !== r.value.functionNodeId ||
        merged.locationNodeId !== r.value.locationNodeId;
      if (
        structureChanged &&
        patch.number === undefined &&
        hasPageNumber(state, merged.functionNodeId, merged.locationNodeId, merged.number, pageId)
      ) {
        after = {
          ...merged,
          number: nextPageNumber(state, merged.functionNodeId, merged.locationNodeId, pageId),
        };
      }
      return ok({ changes: [{ kind: 'page', id: pageId, before: r.value, after }] });
    },
  };
}

/** Löscht die Seite samt allen Objekten (auch auf gesperrten Layern). */
export function deletePage(pageId: EntityId): Command {
  return {
    labelKey: 'commands.deletePage',
    prepare({ state }) {
      const r = lookupPage(state, pageId);
      if (!r.ok) return r;
      const changes: EntityChange[] = [];
      for (const id of state.getPageObjectIds(pageId)) {
        const o = state.pageObjects.get(id);
        if (o !== undefined) changes.push(pageObjectChange(o, null));
      }
      changes.push({ kind: 'page', id: pageId, before: r.value, after: null });
      return ok({ changes });
    },
  };
}

/**
 * Dupliziert eine Seite mit allen Objekten (neue IDs). Nummer: nächste freie derselben Struktur.
 * M5: Klemmen-/Steckerdarstellungen erhalten NEUE Einträge derselben Leiste mit Vorschlagsnamen (wie
 * Einfügen `renumber`); Aderzuordnungen der Leitungen entfallen auf der Kopie (eine Ader trägt sonst zwei
 * Verbindungen); Kabeldefinitionslinien bleiben weitere Darstellungen desselben Kabels.
 * M7: SPS-Kanalsymbole verlieren auf der Kopie ihre Kanalzuordnung (wie Einfügen `renumber`).
 */
export function duplicatePage(pageId: EntityId): Command {
  return {
    labelKey: 'commands.duplicatePage',
    prepare({ state, generateId }) {
      const r = lookupPage(state, pageId);
      if (!r.ok) return r;
      const src = r.value;
      const b = new ChangeBuilder(state);
      const copy: Page = {
        ...src,
        id: generateId(),
        number: nextPageNumber(state, src.functionNodeId, src.locationNodeId),
      };
      b.putPage(copy);
      const sources = state
        .getPageObjectIds(pageId)
        .map((id) => state.pageObjects.get(id))
        .filter((o): o is PageObject => o !== undefined);
      const idMap = new Map<EntityId, EntityId>();
      for (const o of sources) idMap.set(o.id, generateId());
      // Pflicht 5 (wiringEditing.ts): Anker auf die Kopien umsetzen (alle Anker liegen auf der Seite)
      const remap = (end: WireEnd): WireEnd => {
        if (end.type === 'free') return end;
        const target = idMap.get(end.objectId);
        return target === undefined
          ? { type: 'free', point: getWireEndPosition(state, end) ?? { x: 0, y: 0 } }
          : { ...end, objectId: target };
      };
      const entryMap = new Map<EntityId, EntityId>();
      for (const o of sources) {
        const base = { ...o, id: idMap.get(o.id) ?? generateId(), pageId: copy.id } as PageObject;
        let clone: PageObject = base;
        if (base.kind === 'wire') {
          clone = withoutCore({ ...base, from: remap(base.from), to: remap(base.to) });
        } else if (base.kind === 'symbol') {
          // Kopien einer Hauptdarstellung werden weitere Darstellungen (ein Hauptsymbol je Betriebsmittel)
          // M7: die Kopie belegt keinen Kanal ein zweites Mal und wird ein loses SPS-Symbol
          const inst = withoutChannels(
            base.role === 'main' ? { ...base, role: 'secondary' as const } : base,
          );
          clone =
            inst.stripAssignments === undefined
              ? inst
              : withAssignments(
                  inst,
                  assignmentsOnNewEntries(b, inst.stripAssignments, entryMap, generateId),
                );
        }
        b.putObject(clone);
      }
      // Die Kopien hängen am selben Betriebsmittel: Kontakte zählen weiter (ADR 0081)
      numberNewContacts(
        b,
        sources.map((o) => idMap.get(o.id) ?? ''),
      );
      return ok(b.build());
    },
  };
}
