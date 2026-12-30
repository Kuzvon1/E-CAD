import type { Article } from '../contracts/articles';
import type { ChangeSet } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type {
  CrossReferenceEngine,
  CrossReferenceModel,
  CrossReferenceUpdate,
} from '../contracts/crossReference';
import type { EntityId, Page } from '../contracts/document';
import {
  buildGroupIndex,
  buildModelData,
  createPageContext,
  displayOf,
  groupMemberIds,
  groupOf,
  indexAdd,
  indexRemove,
  rebuildGroup,
  sameObjectReferences,
  showsFreeContacts,
  viewOf,
  withState,
} from './model';
import { disciplineOfKind } from '../rules/discipline';
import type { GroupIndex, GroupRef, ModelData, PageContext } from './model';

const EMPTY: ReadonlySet<EntityId> = new Set();

function samePageFrame(a: Page, b: Page): boolean {
  return (
    a.number === b.number &&
    disciplineOfKind(a.kind) === disciplineOfKind(b.kind) &&
    a.functionNodeId === b.functionNodeId &&
    a.locationNodeId === b.locationNodeId &&
    a.templateId === b.templateId &&
    a.format === b.format &&
    a.orientation === b.orientation
  );
}

/**
 * Änderungen, nach denen alles neu berechnet wird: Seitenreihenfolge, Seitennummern, Struktur, Vorlagen
 * (Pfadeinteilung), Projektsymbole (Pole) und die Einstellungen, die die Anzeige bestimmen
 * (`crossReferences`, `designationStyle`). Seitentitel, Raster, Schriftfeldwerte und andere
 * Einstellungen ändern keine Querverweise.
 */
export function requiresFullUpdate(delta: ChangeSet): boolean {
  for (const c of delta.changes) {
    switch (c.kind) {
      case 'structureNode':
      case 'titleBlockTemplate':
      case 'projectSymbol':
        return true;
      case 'page':
        if (c.before === null || c.after === null || !samePageFrame(c.before, c.after)) return true;
        break;
      case 'settings': {
        const { before, after } = c;
        if (before === null || after === null) return true;
        if (
          before.designationStyle !== after.designationStyle ||
          JSON.stringify(before.crossReferences) !== JSON.stringify(after.crossReferences)
        ) {
          return true;
        }
        break;
      }
      default:
        break;
    }
  }
  return false;
}

/** Angaben eines Artikels, von denen der Vorrat abhängt (`resolveDeviceStock`). */
function sameStockData(a: Article | null, b: Article | null): boolean {
  if (a === null || b === null) {
    // Neu oder gelöscht: wirkt sonst nur als Zubehör, und das nur mit Funktionen. Eigene Zuordnungen stehen im ChangeSet.
    return ((a ?? b)?.functions ?? []).length === 0;
  }
  return (
    a.unit === b.unit &&
    a.manufacturer === b.manufacturer &&
    a.orderNumber === b.orderNumber &&
    (a.functions === b.functions || JSON.stringify(a.functions) === JSON.stringify(b.functions)) &&
    (a.accessories === b.accessories ||
      JSON.stringify(a.accessories) === JSON.stringify(b.accessories))
  );
}

/**
 * Artikel oder aktive Variante geändert (ADR 0091): kann freie Kontakte an jedem Betriebsmittel ändern. Nur bei
 * eingeschalteter Einstellung aufgerufen. Preis, Bezeichnung usw. zählen nicht.
 */
function changesAnyStock(delta: ChangeSet): boolean {
  return delta.changes.some(
    (c) =>
      (c.kind === 'article' && !sameStockData(c.before, c.after)) ||
      (c.kind === 'settings' &&
        c.before?.articles.activeVariant !== c.after?.articles.activeVariant),
  );
}

const groupKey = (g: GroupRef): string => `${g.type}\u0000${g.key}`;

/**
 * Inkrementelle Engine (Contract `CrossReferenceEngineFactory`, ADR 0026).
 *
 * - Leiste oder Kabel eines Betriebsmittels angelegt/gelöscht → dessen Gruppe wird neu berechnet (Leisten-
 *   und Kabel-Betriebsmittel haben keine Querverweise).
 * - Hält einen Gruppenindex (Betriebsmittel → Darstellungen, Bezeichnung → Unterbrechungsstellen,
 *   Potenzial → Verbinder) und die Modelldaten; nur Gruppen, deren Mitglieder im ChangeSet vorkommen
 *   (Vorher- UND Nachher-Wert, also auch bei Neuzuordnung, Umbenennung, Seitenwechsel), werden neu
 *   berechnet. Seiten/Struktur/Vorlagen/Projektsymbole/Einstellungen → `all`.
 * - Freie Kontakte im Spiegel (ADR 0091), nur bei eingeschalteter Einstellung: Artikelzuordnung geändert → Gruppe des
 *   Betriebsmittels; Artikel oder aktive Variante geändert → `all`.
 * - `changedObjectIds`: Mitglieder betroffener Gruppen, deren Anzeige sich geändert hat, plus geänderte
 *   Quellobjekte mit Anzeige (vorher oder nachher), weil sich deren Lage geändert haben kann.
 * - Modelldaten werden beim Ändern kopiert (copy-on-write): ein früher geliefertes Modell bleibt gültig.
 */
export function createCrossReferenceEngine(initial: DocumentState): CrossReferenceEngine {
  let ctx: PageContext = createPageContext(initial);
  let index: GroupIndex = buildGroupIndex(initial);
  let data: ModelData = buildModelData(ctx, index);
  let model: CrossReferenceModel | null = null;

  const reset = (state: DocumentState): CrossReferenceUpdate => {
    ctx = createPageContext(state);
    index = buildGroupIndex(state);
    data = buildModelData(ctx, index);
    model = null;
    return { all: true, changedObjectIds: EMPTY };
  };

  return {
    update(state, delta) {
      if (delta === null || requiresFullUpdate(delta)) return reset(state);
      const withFree = showsFreeContacts(state);
      if (withFree && changesAnyStock(delta)) return reset(state);
      ctx = withState(ctx, state);
      const dirty = new Map<string, GroupRef>();
      const touched = new Set<EntityId>();
      for (const c of delta.changes) {
        if (c.kind === 'terminalStrip' || c.kind === 'cable' || c.kind === 'plcModule') {
          // Leiste/Kabel/Baugruppe angelegt oder gelöscht: Querverweise des Betriebsmittels entfallen bzw. kehren zurück.
          for (const v of [c.before, c.after]) {
            if (v === null) continue;
            const g: GroupRef = { type: 'device', key: v.deviceId };
            dirty.set(groupKey(g), g);
          }
          continue;
        }
        if (c.kind === 'articleAssignment' && withFree) {
          for (const v of [c.before, c.after]) {
            if (v?.owner.kind !== 'device') continue;
            const g: GroupRef = { type: 'device', key: v.owner.id };
            dirty.set(groupKey(g), g);
          }
          continue;
        }
        if (c.kind !== 'pageObject') continue;
        // Seiten, die sich in Fachrichtung ändern oder entfallen, führen oben zur vollen Neuberechnung.
        const before = c.before === null ? null : groupOf(state, c.before);
        const after = c.after === null ? null : groupOf(state, c.after);
        if (before !== null) {
          indexRemove(index, before, c.id);
          dirty.set(groupKey(before), before);
          touched.add(c.id);
        }
        if (after !== null) {
          indexAdd(index, after, c.id);
          dirty.set(groupKey(after), after);
          touched.add(c.id);
        }
      }
      if (dirty.size === 0) return { all: false, changedObjectIds: EMPTY };

      const next: ModelData = {
        devices: data.devices,
        continuations: data.continuations,
        potentialConnectors: data.potentialConnectors,
        locations: new Map(data.locations),
        refs: new Map(data.refs),
      };
      const old = data;
      const candidates = new Set<EntityId>(touched);
      for (const g of dirty.values()) for (const id of groupMemberIds(old, g)) candidates.add(id);
      for (const id of candidates) next.locations.delete(id);
      for (const g of dirty.values()) {
        if (g.type === 'device' && next.devices === old.devices)
          next.devices = new Map(old.devices);
        if (g.type === 'continuation' && next.continuations === old.continuations) {
          next.continuations = new Map(old.continuations);
        }
        if (g.type === 'potential' && next.potentialConnectors === old.potentialConnectors) {
          next.potentialConnectors = new Map(old.potentialConnectors);
        }
      }
      for (const g of dirty.values()) {
        for (const l of rebuildGroup(ctx, next, index, g)) candidates.add(l.objectId);
      }
      const changed = new Set<EntityId>();
      for (const id of candidates) {
        const before = old.refs.get(id) ?? null;
        const after = next.locations.has(id) ? displayOf(ctx, next, id) : null;
        if (after === null) next.refs.delete(id);
        else next.refs.set(id, after);
        if (
          !sameObjectReferences(before, after) ||
          (touched.has(id) && (before ?? after) !== null)
        ) {
          changed.add(id);
        }
      }
      data = next;
      model = null;
      return { all: false, changedObjectIds: changed };
    },
    get() {
      model ??= viewOf(ctx, data);
      return model;
    },
  };
}
