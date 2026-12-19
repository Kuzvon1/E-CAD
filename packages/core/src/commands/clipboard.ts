import type { Command, DocumentState } from '../contracts/commands';
import type { Device, FunctionKind, SymbolInstanceObject } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { ClipboardPayload, DuplicateOptions, PasteOptions } from '../contracts/editing';
import { ClipboardFormat, ClipboardLimits } from '../contracts/editing';
import type { EcadResult } from '../contracts/errors';
import type { Point } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import type { ProjectSymbol } from '../contracts/symbol';
import { ProjectSymbolLibraryId, SymbolLimits } from '../contracts/symbol';
import { boxUnion } from '../geometry/box';
import { getObjectBounds } from '../model/bounds';
import { canonicalEquals } from '../model/canonical';
import { ok } from '../result';
import { layoutSymbolInstance } from '../symbols/layout';
import { getOrderedPages } from '../titleblock/pageOrder';
import { ChangeBuilder } from './builder';
import { autoProductCode, findDesignationConflict } from './deviceSupport';
import { failResult, roundDeep } from './helpers';
import { translatePageObject } from './objects';

/** Feste Ersatzmetrik: der Anker der Zwischenablage darf nicht von installierten Schriften abhängen. */
const stubMetrics: TextMetricsProvider = {
  measureLine: (text, height) => Math.round(text.length * height * 0.6),
  lineSpacing: 1.2,
};

function sortKey(state: DocumentState): (o: PageObject) => readonly [number, number, number] {
  const ranks = new Map(getOrderedPages(state).map((p, i) => [p.id, i] as const));
  return (o) => [
    ranks.get(o.pageId) ?? Number.MAX_SAFE_INTEGER,
    state.layers.get(o.layerId)?.sortOrder ?? 0,
    o.z,
  ];
}

/**
 * Rein: Inhalt der Zwischenablage für die genannten Objekte (unbekannte IDs werden übersprungen).
 * Objekte stehen in Zeichenreihenfolge (Seite, Layer, z). Enthält die benutzten Betriebsmittel und
 * Projektsymbole. `anchor` = linke obere Ecke der Auswahl, auf das Projektraster gerundet.
 */
export function copyToClipboard(
  state: DocumentState,
  objectIds: readonly EntityId[],
  projectId: string,
): ClipboardPayload {
  const key = sortKey(state);
  const objects: PageObject[] = [];
  for (const id of new Set(objectIds)) {
    const o = state.pageObjects.get(id);
    if (o !== undefined) objects.push(o);
  }
  objects.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return (
      ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  });

  const devices: Device[] = [];
  const symbols: ProjectSymbol[] = [];
  const seenDevices = new Set<EntityId>();
  const seenSymbols = new Set<EntityId>();
  let box: ReturnType<typeof boxUnion> | null = null;
  for (const o of objects) {
    let b;
    if (o.kind === 'symbol') {
      const sym = state.projectSymbols.get(o.symbolId);
      if (sym !== undefined && !seenSymbols.has(sym.id)) {
        seenSymbols.add(sym.id);
        symbols.push(sym);
      }
      if (o.deviceId !== null && !seenDevices.has(o.deviceId)) {
        const d = state.devices.get(o.deviceId);
        if (d !== undefined) {
          seenDevices.add(d.id);
          devices.push(d);
        }
      }
      b =
        sym === undefined
          ? { minX: o.position.x, minY: o.position.y, maxX: o.position.x, maxY: o.position.y }
          : layoutSymbolInstance(o, sym, {}, stubMetrics).graphicBounds;
    } else {
      b = getObjectBounds(o, stubMetrics);
    }
    box = box === null ? b : boxUnion(box, b);
  }
  const grid = Math.max(state.settings.gridSize, 1);
  const snap = (v: number): number => Math.round(v / grid) * grid + 0;
  return {
    format: ClipboardFormat.id,
    formatVersion: ClipboardFormat.version,
    sourceProjectId: projectId,
    anchor: box === null ? { x: 0, y: 0 } : { x: snap(box.minX), y: snap(box.minY) },
    objects,
    devices,
    projectSymbols: symbols,
  };
}

function defaultLayerFor(o: PageObject): EntityId {
  switch (o.kind) {
    case 'symbol':
      return BuiltinIds.layers.symbols;
    case 'text':
      return BuiltinIds.layers.text;
    case 'dimension':
      return BuiltinIds.layers.dimensions;
    default:
      return BuiltinIds.layers.graphics;
  }
}

interface PastePlan {
  readonly payload: ClipboardPayload;
  /** Zielseite je Objekt. */
  readonly targetPageOf: (o: PageObject) => EntityId;
  readonly delta: Point;
  readonly mode: 'renumber' | 'keep';
  /** Quelle ist das aktuelle Projekt (Betriebsmittel-IDs sind vergleichbar). */
  readonly sameProject: boolean;
}

/** Erster freier Schlüssel `<key>2`, `<key>3` …; hält die Längengrenze der Schlüssel ein. */
function freeSymbolKey(key: string, taken: (candidate: string) => boolean): string {
  for (let n = 2; ; n++) {
    const suffix = String(n);
    const candidate = `${key.slice(0, SymbolLimits.keyMaxLength - suffix.length)}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
}

/** Gemeinsame Logik von Einfügen und Duplizieren; schreibt in den Entwurf. */
function planPaste(
  b: ChangeBuilder,
  plan: PastePlan,
  generateId: () => EntityId,
): EcadResult<void> {
  const { payload } = plan;
  if (
    (payload.format as string) !== ClipboardFormat.id ||
    payload.formatVersion !== ClipboardFormat.version
  ) {
    return failResult('invalidClipboard');
  }
  if (payload.objects.length > ClipboardLimits.maxObjects) return failResult('tooManyObjects');
  const state = b.state;
  const dx = Math.round(plan.delta.x);
  const dy = Math.round(plan.delta.y);
  const ranks = new Map(getOrderedPages(state).map((p, i) => [p.id, i] as const));

  // Projektsymbole übernehmen oder vorhandene verwenden
  const symbolMap = new Map<EntityId, ProjectSymbol>();
  const payloadSymbols = new Map(payload.projectSymbols.map((s) => [s.id, s] as const));
  // In diesem Einfügen neu angelegte Symbole (der Zustand kennt sie noch nicht), je (libraryId, key)
  const createdByKey = new Map<string, ProjectSymbol>();
  const keyOf = (libraryId: string, key: string): string => `${libraryId}\u0000${key}`;
  const lookup = (libraryId: string, key: string): ProjectSymbol | undefined =>
    createdByKey.get(keyOf(libraryId, key)) ?? state.findProjectSymbol(libraryId, key);
  const create = (symbol: ProjectSymbol): ProjectSymbol => {
    b.putSymbol(symbol);
    createdByKey.set(keyOf(symbol.libraryId, symbol.definition.key), symbol);
    return symbol;
  };
  for (const s of payload.projectSymbols) {
    const existing = lookup(s.libraryId, s.definition.key);
    if (existing === undefined) {
      symbolMap.set(s.id, create({ ...s, id: generateId() }));
    } else if (
      s.libraryId !== ProjectSymbolLibraryId ||
      canonicalEquals(existing.definition, s.definition)
    ) {
      // Bibliothekssymbole: die Kopie im Ziel gilt (ADR 0014); Überschreibungen der eingefügten
      // Instanzen werden unten bereinigt. Gleiche Definition: wiederverwenden.
      symbolMap.set(s.id, existing);
    } else {
      // Eigenes Symbol mit gleichem Schlüssel, aber anderer Zeichnung: Kopie unter freiem Schlüssel
      // (eine frühere Kopie derselben Zeichnung unter Suffix-Schlüssel wird wiederverwendet)
      const sameDrawing = (c: ProjectSymbol): boolean =>
        c.libraryId === s.libraryId &&
        c.definition.key.startsWith(s.definition.key) &&
        canonicalEquals({ ...c.definition, key: '' }, { ...s.definition, key: '' });
      const earlier =
        [...createdByKey.values()].find(sameDrawing) ??
        [...state.projectSymbols.values()].find(sameDrawing);
      if (earlier !== undefined) {
        symbolMap.set(s.id, earlier);
      } else {
        const key = freeSymbolKey(s.definition.key, (k) => lookup(s.libraryId, k) !== undefined);
        symbolMap.set(
          s.id,
          create({ ...s, id: generateId(), definition: { ...s.definition, key } }),
        );
      }
    }
  }

  // Betriebsmittel in stabiler Reihenfolge (Zielseite, y, x der ersten Darstellung)
  interface Rep {
    readonly o: SymbolInstanceObject;
    readonly page: EntityId;
    readonly pos: Point;
  }
  const repsByDevice = new Map<EntityId, Rep[]>();
  for (const o of payload.objects) {
    if (o.kind !== 'symbol' || o.deviceId === null) continue;
    const rep: Rep = {
      o,
      page: plan.targetPageOf(o),
      pos: { x: o.position.x + dx, y: o.position.y + dy },
    };
    const list = repsByDevice.get(o.deviceId);
    if (list === undefined) repsByDevice.set(o.deviceId, [rep]);
    else list.push(rep);
  }
  const ordered = [...repsByDevice.entries()]
    .map(([id, reps]) => {
      const first = [...reps].sort(
        (p, q) =>
          (ranks.get(p.page) ?? 0) - (ranks.get(q.page) ?? 0) ||
          p.pos.y - q.pos.y ||
          p.pos.x - q.pos.x,
      )[0];
      return { id, reps, first };
    })
    .sort(
      (p, q) =>
        (ranks.get(p.first?.page ?? '') ?? 0) - (ranks.get(q.first?.page ?? '') ?? 0) ||
        (p.first?.pos.y ?? 0) - (q.first?.pos.y ?? 0) ||
        (p.first?.pos.x ?? 0) - (q.first?.pos.x ?? 0) ||
        (p.id < q.id ? -1 : p.id > q.id ? 1 : 0),
    );

  const deviceMap = new Map<EntityId, EntityId>();
  const reused = new Set<EntityId>();
  const payloadDevices = new Map(payload.devices.map((d) => [d.id, d] as const));
  for (const { id, reps, first } of ordered) {
    const src = payloadDevices.get(id);
    if (src === undefined || first === undefined) continue;
    if (plan.mode === 'keep' && plan.sameProject && b.device(src.id) !== undefined) {
      deviceMap.set(id, src.id);
      reused.add(src.id);
      continue;
    }
    const page = state.pages.get(first.page);
    if (page === undefined) return failResult('unknownPage', { id: first.page });
    const rep = reps.find((r) => r.o.role === 'main') ?? reps[0];
    const sym = rep === undefined ? undefined : payloadSymbols.get(rep.o.symbolId);
    const kind: FunctionKind = sym?.definition.functionKind ?? 'coil';
    let fn: EntityId | null = page.functionNodeId;
    let loc: EntityId | null = page.locationNodeId;
    let code: string;
    if (plan.mode === 'renumber') {
      code = autoProductCode(b, kind, fn, loc);
    } else {
      if (
        src.functionNodeId !== null &&
        state.structureNodes.get(src.functionNodeId)?.aspect === 'function'
      ) {
        fn = src.functionNodeId;
      }
      if (
        src.locationNodeId !== null &&
        state.structureNodes.get(src.locationNodeId)?.aspect === 'location'
      ) {
        loc = src.locationNodeId;
      }
      code = src.productCode;
      if (code !== '' && findDesignationConflict(b, fn, loc, code) !== undefined) {
        code = autoProductCode(b, kind, fn, loc);
      }
    }
    const created: Device = {
      id: generateId(),
      functionNodeId: fn,
      locationNodeId: loc,
      productCode: code,
      description: src.description,
      properties: src.properties,
    };
    b.putDevice(created);
    deviceMap.set(id, created.id);
  }

  // Objekte in Zeichenreihenfolge anlegen
  for (const src of payload.objects) {
    const pageId = plan.targetPageOf(src);
    if (!state.pages.has(pageId)) return failResult('unknownPage', { id: pageId });
    const layerId = state.layers.has(src.layerId) ? src.layerId : defaultLayerFor(src);
    if (state.layers.get(layerId)?.locked === true)
      return failResult('layerLocked', { id: layerId });
    let moved = translatePageObject(src, dx, dy);
    if (moved.kind === 'symbol') {
      const target = symbolMap.get(moved.symbolId);
      if (target === undefined) return failResult('invalidClipboard');
      let deviceId: EntityId | null = null;
      let role = moved.role;
      if (moved.deviceId !== null) {
        const mapped = deviceMap.get(moved.deviceId);
        if (mapped === undefined) return failResult('invalidClipboard');
        deviceId = mapped;
        if (role === 'main' && reused.has(mapped)) {
          if (b.instancesOfDevice(mapped).some((i) => i.role === 'main')) role = 'secondary';
        }
      } else {
        role = 'secondary';
      }
      // Überschreibungen, die die (ggf. abweichende) Zieldefinition nicht kennt, entfernen
      const connections = new Set(target.definition.connections.map((c) => c.id));
      const slots = new Set(target.definition.textSlots.map((sl) => sl.key));
      moved = {
        ...moved,
        symbolId: target.id,
        deviceId,
        role,
        connectionNames: Object.fromEntries(
          Object.entries(moved.connectionNames).filter(([k]) => connections.has(k)),
        ),
        textPlacements: Object.fromEntries(
          Object.entries(moved.textPlacements).filter(([k]) => slots.has(k)),
        ),
      };
    }
    b.putObject(
      roundDeep({
        ...moved,
        id: generateId(),
        pageId,
        layerId,
        z: b.topZ(pageId, layerId) + 1,
      }),
    );
  }
  return ok(undefined);
}

/**
 * Einfügen aus der Zwischenablage auf eine Seite (neue IDs). Kennzeichen siehe `PasteDesignationMode`
 * (editing.ts). Projektsymbole mit gleicher Herkunft im Ziel werden wiederverwendet.
 */
export function pasteObjects(payload: ClipboardPayload, options: PasteOptions): Command {
  return {
    labelKey: 'commands.pasteObjects',
    prepare({ state, generateId }) {
      if (!state.pages.has(options.targetPageId)) {
        return failResult('unknownPage', { id: options.targetPageId });
      }
      const b = new ChangeBuilder(state);
      const r = planPaste(
        b,
        {
          payload,
          targetPageOf: () => options.targetPageId,
          delta: {
            x: Math.round(options.position.x) - payload.anchor.x,
            y: Math.round(options.position.y) - payload.anchor.y,
          },
          mode: options.designation,
          sameProject: payload.sourceProjectId === options.projectId,
        },
        generateId,
      );
      if (!r.ok) return r;
      return ok(b.build());
    },
  };
}

/** Dupliziert Objekte auf ihren Seiten mit Versatz (Zwischenablage ohne Umweg). */
export function duplicateObjects(
  objectIds: readonly EntityId[],
  offset: Point,
  options: DuplicateOptions,
): Command {
  return {
    labelKey: 'commands.duplicateObjects',
    prepare({ state, generateId }) {
      for (const id of new Set(objectIds)) {
        if (!state.pageObjects.has(id)) return failResult('unknownObject', { id });
      }
      const b = new ChangeBuilder(state);
      const payload = copyToClipboard(state, objectIds, '');
      const r = planPaste(
        b,
        {
          payload,
          targetPageOf: (o) => o.pageId,
          delta: offset,
          mode: options.designation,
          sameProject: true,
        },
        generateId,
      );
      if (!r.ok) return r;
      return ok(b.build());
    },
  };
}
