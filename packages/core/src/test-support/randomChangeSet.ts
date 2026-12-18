import type { ChangeSet, EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Layer, Page, PageObject, PageObjectKind, StructureNode } from '../contracts/document';
import { PageObjectKinds, ProjectSettingsId } from '../contracts/document';
import { createRandomObject, defaultLayerFor } from './randomObjects';
import type { Rng } from './rng';

/**
 * Erzeugt ein gültiges, zufälliges ChangeSet für `state` (Property-Tests: Inversion, Komposition,
 * Persistenz-Äquivalenz). Gleicher Zustand, gleicher RNG-Zustand und gleiche ID-Folge → gleiches Ergebnis.
 * Pro Aufruf 1–4 Operationen; kein (kind, id) kommt doppelt vor; Referenzen bleiben am Ende gültig.
 */
export function generateRandomChangeSet(
  state: DocumentState,
  rng: Rng,
  generateId: () => string,
): ChangeSet {
  const changes: EntityChange[] = [];
  const touched = new Set<string>();
  const claim = (kind: string, id: string): boolean => {
    const key = `${kind}\u0000${id}`;
    if (touched.has(key)) return false;
    touched.add(key);
    return true;
  };
  const deletedPages = new Set<string>();
  const usedPages = new Set<string>();
  const pageIds = [...state.pages.keys()].sort();
  const objectIds = [...state.pageObjects.keys()].sort();
  const layerIds = [...state.layers.keys()].sort();
  const nodeIds = [...state.structureNodes.keys()].sort();
  const pickObject = (): PageObject | undefined => {
    if (objectIds.length === 0) return undefined;
    return state.pageObjects.get(rng.pick(objectIds));
  };

  const ops = rng.int(1, 4);
  for (let n = 0; n < ops; n++) {
    const op = rng.int(0, 11);
    switch (op) {
      case 0:
      case 1: {
        // Objekte anlegen
        if (pageIds.length === 0) break;
        const pageId = rng.pick(pageIds);
        if (deletedPages.has(pageId)) break;
        usedPages.add(pageId);
        const count = rng.int(1, 5);
        const maxZ = state.getPageObjectIds(pageId).length;
        for (let i = 0; i < count; i++) {
          const kind: PageObjectKind = rng.pick(PageObjectKinds);
          const id = generateId();
          const layerId = rng.bool(0.8) ? defaultLayerFor(kind) : rng.pick(layerIds);
          const after = createRandomObject(rng, { id, pageId, layerId, z: maxZ + i }, kind);
          if (claim('pageObject', id))
            changes.push({ kind: 'pageObject', id, before: null, after });
        }
        break;
      }
      case 2: {
        // Objekt ändern (gleiche ID, neue Geometrie/Stil, evtl. Layer/z)
        const o = pickObject();
        if (o === undefined || !claim('pageObject', o.id)) break;
        const layerId = rng.bool(0.3) ? rng.pick(layerIds) : o.layerId;
        const after = createRandomObject(
          rng,
          { id: o.id, pageId: o.pageId, layerId, z: rng.bool() ? o.z : rng.int(-5, 500) },
          o.kind,
        );
        changes.push({ kind: 'pageObject', id: o.id, before: o, after });
        break;
      }
      case 3: {
        // Objekte löschen
        const count = rng.int(1, 4);
        for (let i = 0; i < count; i++) {
          const o = pickObject();
          if (o === undefined || !claim('pageObject', o.id)) continue;
          changes.push({ kind: 'pageObject', id: o.id, before: o, after: null });
        }
        break;
      }
      case 4: {
        // Layer-Eigenschaften
        const l: Layer | undefined = state.layers.get(rng.pick(layerIds));
        if (l === undefined || !claim('layer', l.id)) break;
        const after: Layer = {
          ...l,
          visible: rng.bool(0.8),
          locked: rng.bool(0.2),
          printable: rng.bool(0.8),
          color: rng.pick(['#000000', '#ff0000', '#00aa00']),
          sortOrder: rng.bool(0.3) ? rng.int(-3, 12) : l.sortOrder,
        };
        changes.push({ kind: 'layer', id: l.id, before: l, after });
        break;
      }
      case 5: {
        // Layer anlegen (begrenzt, damit lange Folgen das Layerlimit nicht erreichen)
        if (state.layers.size >= 100) break;
        const id = generateId();
        if (!claim('layer', id)) break;
        const after: Layer = {
          id,
          name: `Layer ${id.slice(-4)}`,
          builtinKey: null,
          color: '#336699',
          lineWidth: 25,
          lineType: 'solid',
          visible: true,
          locked: false,
          printable: true,
          sortOrder: rng.int(5, 20),
        };
        changes.push({ kind: 'layer', id, before: null, after });
        break;
      }
      case 6: {
        // Seite anlegen, ggf. mit Objekten
        const id = generateId();
        if (!claim('page', id)) break;
        const used = new Set([...state.pages.values()].map((p) => p.number));
        let number = rng.int(1, 50);
        while (
          used.has(number) ||
          changes.some((c) => c.kind === 'page' && c.after?.number === number)
        )
          number++;
        const page: Page = {
          id,
          kind: rng.pick(['schematic', 'cover', 'overview'] as const),
          functionNodeId: null,
          locationNodeId: null,
          number,
          title: `Seite ${String(number)}`,
          format: rng.pick(['A4', 'A3', 'A2'] as const),
          orientation: rng.pick(['landscape', 'portrait'] as const),
          templateId: state.settings.defaultTemplateId,
          gridSize: null,
          fieldValues: {},
        };
        // Seitennummer gilt je (null, null)-Kombination – Kollision mit bestehenden Seiten ohne Struktur vermeiden
        if (
          [...state.pages.values()].some(
            (p) => p.functionNodeId === null && p.locationNodeId === null && p.number === number,
          )
        )
          break;
        changes.push({ kind: 'page', id, before: null, after: page });
        const count = rng.int(0, 3);
        for (let i = 0; i < count; i++) {
          const kind: PageObjectKind = rng.pick(PageObjectKinds);
          const oid = generateId();
          const after = createRandomObject(
            rng,
            { id: oid, pageId: id, layerId: defaultLayerFor(kind), z: i },
            kind,
          );
          if (claim('pageObject', oid))
            changes.push({ kind: 'pageObject', id: oid, before: null, after });
        }
        break;
      }
      case 7: {
        // Seite samt Objekten löschen (nur wenn keine ihrer Objekte schon berührt wurden)
        if (pageIds.length === 0) break;
        const pid = rng.pick(pageIds);
        const page = state.pages.get(pid);
        if (page === undefined) break;
        const oids = state.getPageObjectIds(pid);
        if (
          usedPages.has(pid) ||
          oids.some((oid) => touched.has(`pageObject\u0000${oid}`)) ||
          !claim('page', pid)
        )
          break;
        deletedPages.add(pid);
        for (const oid of oids) {
          const o = state.pageObjects.get(oid);
          if (o !== undefined && claim('pageObject', oid)) {
            changes.push({ kind: 'pageObject', id: oid, before: o, after: null });
          }
        }
        changes.push({ kind: 'page', id: pid, before: page, after: null });
        break;
      }
      case 8: {
        // Seiteneigenschaften
        if (pageIds.length === 0) break;
        const pid = rng.pick(pageIds);
        const page = state.pages.get(pid);
        if (page === undefined || !claim('page', pid)) break;
        const after: Page = {
          ...page,
          title: `Titel ${String(rng.int(0, 999))}`,
          gridSize: rng.bool() ? null : rng.pick([100, 250, 500]),
          fieldValues: rng.bool() ? { drawnBy: `X${String(rng.int(0, 9))}` } : {},
        };
        changes.push({ kind: 'page', id: pid, before: page, after });
        break;
      }
      case 9: {
        // Strukturknoten anlegen oder (wenn unbenutzt) löschen
        if (nodeIds.length > 0 && rng.bool(0.4)) {
          const nid = rng.pick(nodeIds);
          const node = state.structureNodes.get(nid);
          if (node === undefined) break;
          const inUse =
            [...state.structureNodes.values()].some((c) => c.parentId === nid) ||
            [...state.pages.values()].some(
              (p) => p.functionNodeId === nid || p.locationNodeId === nid,
            );
          if (inUse || !claim('structureNode', nid)) break;
          changes.push({ kind: 'structureNode', id: nid, before: node, after: null });
          break;
        }
        const id = generateId();
        if (!claim('structureNode', id)) break;
        const after: StructureNode = {
          id,
          aspect: rng.pick(['function', 'location'] as const),
          parentId: null,
          code: `N${id.slice(-6).toUpperCase()}`,
          description: '',
          sortOrder: rng.int(0, 100),
        };
        changes.push({ kind: 'structureNode', id, before: null, after });
        break;
      }
      case 10: {
        // Projekteigenschaft setzen/entfernen
        const key = rng.pick(['customer', 'author', 'plantName', 'custom1']);
        if (!claim('property', key)) break;
        const before = state.properties.get(key) ?? null;
        if (before !== null && rng.bool(0.4)) {
          changes.push({ kind: 'property', id: key, before, after: null });
        } else {
          changes.push({
            kind: 'property',
            id: key,
            before,
            after: { key, value: `Wert ${String(rng.int(0, 99))}` },
          });
        }
        break;
      }
      default: {
        // Einstellungen
        if (!claim('settings', ProjectSettingsId)) break;
        const after = {
          ...state.settings,
          gridSize: rng.pick([100, 200, 250, 400, 500]),
          defaultTextHeight: rng.pick([250, 350, 500]),
        };
        changes.push({ kind: 'settings', id: ProjectSettingsId, before: state.settings, after });
        break;
      }
    }
  }
  return { changes };
}
