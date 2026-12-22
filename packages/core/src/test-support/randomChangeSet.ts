import type { ChangeSet, EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Device, SymbolInstanceObject } from '../contracts/device';
import type { Layer, Page, PageObject, StructureNode } from '../contracts/document';
import { BuiltinIds, ProjectSettingsId } from '../contracts/document';
import { SymbolRotations, type ProjectSymbol } from '../contracts/symbol';
import {
  GraphicObjectKinds,
  createRandomObject,
  defaultLayerFor,
  type GraphicObjectKind,
} from './randomObjects';
import {
  TestConnectionGrid,
  TestLibraryId,
  TestLibraryVersion,
  testSymbolList,
} from './testSymbols';
import type { Rng } from './rng';
import {
  JunctionStyles,
  PotentialTypes,
  WireColorCodes,
  WireCrossSectionPresets,
  WiringPageObjectKinds,
  type PotentialDefinition,
  type WireEnd,
  type WireObject,
} from '../contracts/wiring';
import type { Point } from '../contracts/geometry';
import { ConnectionDirections } from '../contracts/symbol';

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
  // Layer `crossReferences` (M4) trägt nur abgeleitete Querverweise, keine Objekte, und Layer `cables` (M5)
  // nur Kabeldefinitionslinien; beide zählen hier nicht mit, damit die Zufallsfolgen fester Seeds aus
  // M1–M4 unverändert bleiben (Auswahl und Layergrenze unten).
  const layerIds = [...state.layers.keys()]
    .filter(
      (l) =>
        l !== BuiltinIds.layers.crossReferences &&
        l !== BuiltinIds.layers.cables &&
        l !== BuiltinIds.layers.cabinet,
    )
    .sort();
  const nodeIds = [...state.structureNodes.keys()].sort();
  const pickObject = (): PageObject | undefined => {
    if (objectIds.length === 0) return undefined;
    return state.pageObjects.get(rng.pick(objectIds));
  };
  const isWiring = (kind: string | undefined): boolean =>
    kind !== undefined && (WiringPageObjectKinds as readonly string[]).includes(kind);
  const graphicIds = objectIds.filter((id) => {
    const kind = state.pageObjects.get(id)?.kind;
    return kind !== 'symbol' && !isWiring(kind);
  });
  /** Objekte, auf die im Set neue Leitungen verweisen (dürfen nicht gelöscht werden). */
  const anchoredInCs = new Set<string>();
  /** Neue Leitungen je Knoten im Set (Belegungsgrenze). */
  const newWiresAt = new Map<string, number>();
  /** Potenziale, die im Set von neuen Verbindern benutzt werden. */
  const usedPotentials = new Set<string>();
  /** Löscht `o` samt angehängter Leitungen; `false`, wenn das nicht konfliktfrei geht. */
  const deleteWithWires = (o: PageObject): boolean => {
    if (anchoredInCs.has(o.id)) return false;
    const wires = state.getAttachedWireIds(o.id);
    if (wires.some((w) => touched.has(`pageObject\u0000${w}`))) return false;
    if (!claim('pageObject', o.id)) return false;
    for (const w of wires) {
      const before = state.pageObjects.get(w);
      if (before !== undefined && claim('pageObject', w)) {
        changes.push({ kind: 'pageObject', id: w, before, after: null });
      }
    }
    changes.push({ kind: 'pageObject', id: o.id, before: o, after: null });
    return true;
  };
  /** Knickpunkt neben jedem Anker (Anker liegen auf dem 4-mm- bzw. 2-mm-Raster). */
  const vertexPoint = (): Point => ({
    x: rng.int(10, 90) * 400 + 100,
    y: rng.int(10, 60) * 400 + 100,
  });
  const pickGraphic = (): PageObject | undefined => {
    if (graphicIds.length === 0) return undefined;
    return state.pageObjects.get(rng.pick(graphicIds));
  };
  const usedSymbols = new Set<string>();
  const reusedDevices = new Set<string>();
  const createdSymbols = new Map<string, ProjectSymbol>();

  const ops = rng.int(1, 4);
  for (let n = 0; n < ops; n++) {
    const op = rng.int(0, 21);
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
          const kind: GraphicObjectKind = rng.pick(GraphicObjectKinds);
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
        const o = pickGraphic();
        if (o === undefined || o.kind === 'symbol' || isWiring(o.kind)) break;
        if (!claim('pageObject', o.id)) break;
        const layerId = rng.bool(0.3) ? rng.pick(layerIds) : o.layerId;
        const after = createRandomObject(
          rng,
          { id: o.id, pageId: o.pageId, layerId, z: rng.bool() ? o.z : rng.int(-5, 500) },
          o.kind as GraphicObjectKind,
        );
        changes.push({ kind: 'pageObject', id: o.id, before: o, after });
        break;
      }
      case 3: {
        // Objekte löschen
        const count = rng.int(1, 4);
        for (let i = 0; i < count; i++) {
          const o = pickObject();
          if (o === undefined || touched.has(`pageObject\u0000${o.id}`)) continue;
          deleteWithWires(o);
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
        if (layerIds.length >= 100) break;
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
          const kind: GraphicObjectKind = rng.pick(GraphicObjectKinds);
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
            ) ||
            [...state.devices.values()].some(
              (d) => d.functionNodeId === nid || d.locationNodeId === nid,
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
      case 12: {
        // Symbol platzieren (Projektsymbol bei Bedarf anlegen, Betriebsmittel neu oder vorhandenes)
        if (pageIds.length === 0) break;
        const pageId = rng.pick(pageIds);
        if (deletedPages.has(pageId)) break;
        const def = rng.pick(testSymbolList);
        let sym: ProjectSymbol | undefined =
          createdSymbols.get(def.key) ?? state.findProjectSymbol(TestLibraryId, def.key);
        if (
          sym !== undefined &&
          touched.has(`projectSymbol\u0000${sym.id}`) &&
          !createdSymbols.has(def.key)
        )
          break;
        if (sym === undefined) {
          const sid = generateId();
          if (!claim('projectSymbol', sid)) break;
          sym = {
            id: sid,
            libraryId: TestLibraryId,
            libraryVersion: TestLibraryVersion,
            connectionGrid: TestConnectionGrid,
            definition: def,
          };
          createdSymbols.set(def.key, sym);
          changes.push({ kind: 'projectSymbol', id: sid, before: null, after: sym });
        }
        usedSymbols.add(sym.id);
        usedPages.add(pageId);
        let deviceId: string | null = null;
        let role: 'main' | 'secondary' = 'secondary';
        const noDevice = def.functionKind === 'earth';
        if (!noDevice) {
          const existing = [...state.devices.keys()].sort();
          if (existing.length > 0 && rng.bool(0.5)) {
            deviceId = rng.pick(existing);
            if (touched.has(`device\u0000${deviceId}`)) break;
            reusedDevices.add(deviceId);
          } else {
            const did = generateId();
            if (!claim('device', did)) break;
            const device: Device = {
              id: did,
              functionNodeId: null,
              locationNodeId: null,
              productCode: rng.bool(0.8) ? `Q${did.slice(-8).toUpperCase()}` : '',
              description: rng.bool() ? `Gerät ${String(rng.int(0, 99))}` : '',
              properties: rng.bool(0.3) ? { technicalData: `${String(rng.int(1, 99))} kW` } : {},
            };
            changes.push({ kind: 'device', id: did, before: null, after: device });
            deviceId = did;
            role = 'main';
          }
        }
        const oid = generateId();
        if (!claim('pageObject', oid)) break;
        const inst: SymbolInstanceObject = {
          id: oid,
          pageId,
          layerId: BuiltinIds.layers.symbols,
          z: state.getPageObjectIds(pageId).length,
          kind: 'symbol',
          symbolId: sym.id,
          deviceId,
          role,
          position: { x: rng.int(10, 90) * 400, y: rng.int(10, 60) * 400 },
          rotation: rng.pick(SymbolRotations),
          mirrored: rng.bool(),
          connectionNames: rng.bool(0.2) ? { c1: String(rng.int(1, 99)) } : {},
          textPlacements: rng.bool(0.2)
            ? { designation: { offset: { x: rng.int(-500, 500), y: 0 }, visible: rng.bool() } }
            : {},
        };
        changes.push({ kind: 'pageObject', id: oid, before: null, after: inst });
        break;
      }
      case 13: {
        // Symbolinstanz ändern (Lage, Texte, Anschlussnamen)
        const symbolIds = objectIds.filter((id) => state.pageObjects.get(id)?.kind === 'symbol');
        if (symbolIds.length === 0) break;
        const o = state.pageObjects.get(rng.pick(symbolIds));
        if (o?.kind !== 'symbol' || !claim('pageObject', o.id)) break;
        usedPages.add(o.pageId);
        const after: SymbolInstanceObject = {
          ...o,
          position: { x: rng.int(10, 90) * 400, y: rng.int(10, 60) * 400 },
          rotation: rng.pick(SymbolRotations),
          mirrored: rng.bool(),
          connectionNames: rng.bool(0.3) ? { c2: String(rng.int(1, 99)) } : {},
          textPlacements: rng.bool(0.3)
            ? { description: { offset: { x: 0, y: rng.int(-300, 300) }, visible: rng.bool() } }
            : {},
        };
        changes.push({ kind: 'pageObject', id: o.id, before: o, after });
        break;
      }
      case 14: {
        // Betriebsmittel samt allen Darstellungen löschen
        const deviceIds = [...state.devices.keys()].sort();
        if (deviceIds.length === 0) break;
        const did = rng.pick(deviceIds);
        const dev = state.devices.get(did);
        if (dev === undefined || reusedDevices.has(did)) break;
        const ids = state.getDeviceObjectIds(did);
        if (
          ids.some(
            (oid) =>
              touched.has(`pageObject\u0000${oid}`) ||
              deletedPages.has(state.pageObjects.get(oid)?.pageId ?? ''),
          ) ||
          !claim('device', did)
        ) {
          break;
        }
        if (
          ids.some(
            (oid) =>
              anchoredInCs.has(oid) ||
              state.getAttachedWireIds(oid).some((w) => touched.has(`pageObject\u0000${w}`)),
          )
        ) {
          break;
        }
        for (const oid of ids) {
          const o = state.pageObjects.get(oid);
          if (o !== undefined) {
            usedPages.add(o.pageId);
            deleteWithWires(o);
          }
        }
        changes.push({ kind: 'device', id: did, before: dev, after: null });
        break;
      }
      case 15: {
        // Betriebsmittel ändern (Funktionstext, Eigenschaft)
        const deviceIds = [...state.devices.keys()].sort();
        if (deviceIds.length === 0) break;
        const did = rng.pick(deviceIds);
        const dev = state.devices.get(did);
        if (dev === undefined || !claim('device', did)) break;
        const after: Device = {
          ...dev,
          description: `Text ${String(rng.int(0, 999))}`,
          properties: rng.bool() ? { technicalData: `${String(rng.int(1, 99))} A` } : {},
        };
        changes.push({ kind: 'device', id: did, before: dev, after });
        break;
      }
      case 16: {
        // unbenutztes Projektsymbol löschen
        const free = [...state.projectSymbols.values()]
          .filter((s) => state.getSymbolUsage(s.id).length === 0 && !usedSymbols.has(s.id))
          .map((s) => s.id)
          .sort();
        if (free.length === 0) break;
        const sid = rng.pick(free);
        const before = state.projectSymbols.get(sid);
        if (before === undefined || !claim('projectSymbol', sid)) break;
        changes.push({ kind: 'projectSymbol', id: sid, before, after: null });
        break;
      }
      case 17:
      case 18: {
        // Leitung zwischen zwei Ankern derselben Seite (Anschluss, Knoten, Verbinder, frei)
        if (pageIds.length === 0) break;
        const pageId = rng.pick(pageIds);
        if (deletedPages.has(pageId)) break;
        const anchors: WireEnd[] = [];
        for (const oid of state.getPageObjectIds(pageId)) {
          if (touched.has(`pageObject\u0000${oid}`)) continue;
          const o = state.pageObjects.get(oid);
          if (o === undefined) continue;
          if (o.kind === 'symbol') {
            const sym = state.projectSymbols.get(o.symbolId);
            for (const c of sym?.definition.connections ?? []) {
              anchors.push({ type: 'connection', objectId: o.id, connectionId: c.id });
            }
          } else if (o.kind === 'junction') {
            const n = state.getAttachedWireIds(o.id).length + (newWiresAt.get(o.id) ?? 0);
            if (n < 4) anchors.push({ type: 'junction', objectId: o.id });
          } else if (o.kind === 'potentialConnector' || o.kind === 'continuation') {
            anchors.push({ type: 'connector', objectId: o.id });
          }
        }
        const freeEnd = (): WireEnd => ({
          type: 'free',
          point: { x: rng.int(10, 90) * 400, y: rng.int(10, 60) * 400 },
        });
        const pickEnd = (): WireEnd =>
          anchors.length > 0 && rng.bool(0.8) ? rng.pick(anchors) : freeEnd();
        const from = pickEnd();
        let to = pickEnd();
        const key = (e: WireEnd): string =>
          e.type === 'free'
            ? `f${String(e.point.x)},${String(e.point.y)}`
            : `${e.objectId}/${e.type === 'connection' ? e.connectionId : ''}`;
        if (key(from) === key(to)) to = freeEnd();
        if (key(from) === key(to)) break;
        // gleicher Knoten an beiden Enden ist ausgeschlossen (verschiedene Schlüssel)
        if (from.type === 'junction' && to.type === 'junction' && from.objectId === to.objectId) {
          break;
        }
        const id = generateId();
        if (!claim('pageObject', id)) break;
        const vertices: Point[] = [];
        const nv = rng.int(1, 3);
        for (let i = 0; i < nv; i++) {
          const v = vertexPoint();
          const prev = vertices[vertices.length - 1];
          if (prev?.x !== v.x || prev.y !== v.y) vertices.push(v);
        }
        const numbered = rng.bool(0.4);
        const wire: WireObject = {
          id,
          pageId,
          layerId: BuiltinIds.layers.wires,
          z: state.getPageObjectIds(pageId).length + n,
          kind: 'wire',
          from,
          to,
          vertices,
          routing: rng.pick(['auto', 'manual'] as const),
          attributes: {
            number: numbered ? String(rng.int(1, 999)) : '',
            numberSource: numbered ? rng.pick(['auto', 'manual'] as const) : 'none',
            crossSection: rng.bool(0.5) ? rng.pick(WireCrossSectionPresets) : null,
            color: rng.bool(0.5) ? rng.pick(WireColorCodes) : rng.bool(0.2) ? 'GNYE' : null,
          },
          stroke: { color: null, width: rng.bool(0.8) ? null : 35, lineType: null },
          label: rng.bool(0.8)
            ? null
            : { offset: { x: rng.int(-300, 300), y: 0 }, visible: rng.bool() },
        };
        for (const e of [from, to]) {
          if (e.type === 'free') continue;
          anchoredInCs.add(e.objectId);
          if (e.type === 'junction')
            newWiresAt.set(e.objectId, (newWiresAt.get(e.objectId) ?? 0) + 1);
        }
        usedPages.add(pageId);
        changes.push({ kind: 'pageObject', id, before: null, after: wire });
        break;
      }
      case 19: {
        // Knoten, Potenzialverbinder oder Unterbrechungsstelle platzieren
        if (pageIds.length === 0) break;
        const pageId = rng.pick(pageIds);
        if (deletedPages.has(pageId)) break;
        const id = generateId();
        if (!claim('pageObject', id)) break;
        const base = {
          id,
          pageId,
          z: state.getPageObjectIds(pageId).length + 100 + n,
          position: { x: rng.int(10, 90) * 400, y: rng.int(10, 60) * 400 },
        };
        const which = rng.int(0, 2);
        if (which === 0) {
          changes.push({
            kind: 'pageObject',
            id,
            before: null,
            after: {
              ...base,
              layerId: BuiltinIds.layers.wires,
              kind: 'junction',
              style: rng.pick(JunctionStyles),
            },
          });
        } else if (which === 1) {
          const existing = [...state.potentials.keys()]
            .sort()
            .filter((pid) => !touched.has(`potential\u0000${pid}`));
          let potentialId: string;
          if (existing.length > 0 && rng.bool(0.6)) {
            potentialId = rng.pick(existing);
          } else {
            potentialId = generateId();
            if (!claim('potential', potentialId)) break;
            const def: PotentialDefinition = {
              id: potentialId,
              name: `P${potentialId.slice(-6).toUpperCase()}`,
              type: rng.pick(PotentialTypes),
              voltage: rng.bool() ? '230 V AC' : '',
              description: '',
              defaultColor: rng.bool() ? rng.pick(WireColorCodes) : null,
              defaultCrossSection: rng.bool() ? 1500 : null,
            };
            changes.push({ kind: 'potential', id: potentialId, before: null, after: def });
          }
          usedPotentials.add(potentialId);
          changes.push({
            kind: 'pageObject',
            id,
            before: null,
            after: {
              ...base,
              layerId: BuiltinIds.layers.connectors,
              kind: 'potentialConnector',
              potentialId,
              direction: rng.pick(ConnectionDirections),
              label: null,
            },
          });
        } else {
          changes.push({
            kind: 'pageObject',
            id,
            before: null,
            after: {
              ...base,
              layerId: BuiltinIds.layers.connectors,
              kind: 'continuation',
              name: rng.pick(['L1.1', 'X1', '24V', 'A 2']),
              direction: rng.pick(ConnectionDirections),
              label: rng.bool(0.8) ? null : { offset: { x: 0, y: -200 }, visible: true },
            },
          });
        }
        usedPages.add(pageId);
        break;
      }
      case 20: {
        // Potenzial anlegen, umbenennen oder (wenn unbenutzt) löschen
        const ids = [...state.potentials.keys()].sort();
        const pid = ids.length > 0 && rng.bool(0.6) ? rng.pick(ids) : null;
        const before = pid === null ? undefined : state.potentials.get(pid);
        if (pid === null || before === undefined) {
          const id = generateId();
          if (!claim('potential', id)) break;
          changes.push({
            kind: 'potential',
            id,
            before: null,
            after: {
              id,
              name: `Q${id.slice(-6).toUpperCase()}`,
              type: rng.pick(PotentialTypes),
              voltage: '',
              description: '',
              defaultColor: null,
              defaultCrossSection: null,
            },
          });
          break;
        }
        if (usedPotentials.has(pid) || !claim('potential', pid)) break;
        if (state.getPotentialConnectorIds(pid).length === 0 && rng.bool(0.5)) {
          changes.push({ kind: 'potential', id: pid, before, after: null });
        } else {
          const name = `R${generateId().slice(-6).toUpperCase()}`;
          changes.push({ kind: 'potential', id: pid, before, after: { ...before, name } });
        }
        break;
      }
      case 21: {
        // Leitung, Knoten oder Verbinder ändern (ohne Anker)
        const wiringIds = objectIds.filter((oid) => isWiring(state.pageObjects.get(oid)?.kind));
        if (wiringIds.length === 0) break;
        const o = state.pageObjects.get(rng.pick(wiringIds));
        if (o === undefined || !claim('pageObject', o.id)) break;
        usedPages.add(o.pageId);
        let after: PageObject;
        switch (o.kind) {
          case 'wire': {
            const numbered = rng.bool(0.5);
            after = {
              ...o,
              vertices: rng.bool(0.5) ? [vertexPoint()] : o.vertices,
              routing: rng.pick(['auto', 'manual'] as const),
              attributes: {
                number: numbered ? `W${String(rng.int(1, 99))}` : '',
                numberSource: numbered ? 'manual' : 'none',
                crossSection: rng.bool() ? rng.pick(WireCrossSectionPresets) : null,
                color: rng.bool() ? rng.pick(WireColorCodes) : null,
              },
            };
            break;
          }
          case 'junction':
            after = { ...o, style: rng.pick(JunctionStyles) };
            break;
          case 'potentialConnector':
            after = { ...o, direction: rng.pick(ConnectionDirections) };
            break;
          case 'continuation':
            after = {
              ...o,
              name: rng.pick(['L1.1', 'X1', 'X2']),
              direction: rng.pick(ConnectionDirections),
            };
            break;
          default:
            after = o;
        }
        changes.push({ kind: 'pageObject', id: o.id, before: o, after });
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
