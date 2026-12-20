import type { EntityChange } from '../contracts/changes';
import type { BuildCircuitDocument, CircuitSchematicFixture } from '../contracts/circuitFixture';
import type { Device, DeviceRole, SymbolInstanceObject } from '../contracts/device';
import type { EntityId, Page, PageObject } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { ProjectSymbol, SymbolDefinition } from '../contracts/symbol';
import type {
  ContinuationObject,
  JunctionObject,
  PotentialConnectorObject,
  PotentialDefinition,
  WireEnd,
  WireObject,
} from '../contracts/wiring';
import { applyChangeSet } from '../model/changes';
import { createDocumentState } from '../model/state';
import { ecadError, err } from '../result';
import { createSequentialIdGenerator } from './ids';
import { buildEmptySnapshot } from './snapshot';

/**
 * Testschaltungen (M3-Abnahme, ADR 0020): baut aus der M2-Gerätebeschreibung (`*.devices.json`) und der
 * Schaltplanbeschreibung (`*.schematic.json`) einen gültigen Zustand über EIN ChangeSet. Leitungen werden
 * direkt angelegt (ohne Routing, Knickpunkte aus der Beschreibung, Routing-Modus `manual`).
 * IDs deterministisch (`createSequentialIdGenerator('circuit:<name>')`), Reihenfolge: Seiten,
 * Projektsymbole, Betriebsmittel, Instanzen, Potenziale, Knoten, Potenzialverbinder,
 * Unterbrechungsstellen, Leitungen.
 */

class FixtureError extends Error {}

const fail = (detail: string): never => {
  throw new FixtureError(detail);
};

interface DeviceFixture {
  readonly productCode: string;
  readonly description: string;
  readonly symbols: readonly {
    readonly ref: string;
    readonly key: string;
    readonly role: DeviceRole;
  }[];
}

function parseDevices(raw: unknown): readonly DeviceFixture[] {
  const list = (raw as { devices?: unknown } | null)?.devices;
  if (!Array.isArray(list)) return fail('devices: expected array');
  return list.map((d: unknown, i): DeviceFixture => {
    const o = d as Partial<Record<keyof DeviceFixture, unknown>> | null;
    if (o === null || typeof o !== 'object') return fail(`devices[${String(i)}]: expected object`);
    if (typeof o.productCode !== 'string') return fail(`devices[${String(i)}].productCode`);
    if (!Array.isArray(o.symbols)) return fail(`devices[${String(i)}].symbols`);
    const symbols = o.symbols.map((s: unknown, j): DeviceFixture['symbols'][number] => {
      const so = s as { ref?: unknown; key?: unknown; role?: unknown } | null;
      if (
        typeof so?.ref !== 'string' ||
        typeof so.key !== 'string' ||
        (so.role !== 'main' && so.role !== 'secondary')
      ) {
        return fail(`devices[${String(i)}].symbols[${String(j)}]`);
      }
      return { ref: so.ref, key: so.key, role: so.role };
    });
    return {
      productCode: o.productCode,
      description: typeof o.description === 'string' ? o.description : '',
      symbols,
    };
  });
}

/** Contract `BuildCircuitDocument`. */
export const buildCircuitDocument: BuildCircuitDocument = (input) => {
  try {
    return build(input.devices, input.schematic, input);
  } catch (e) {
    if (e instanceof FixtureError) return err(ecadError('VALIDATION_FAILED', undefined, e.message));
    throw e;
  }
};

function build(
  rawDevices: unknown,
  schematic: CircuitSchematicFixture,
  source: Parameters<BuildCircuitDocument>[0],
): ReturnType<BuildCircuitDocument> {
  const devices = parseDevices(rawDevices);
  const gen = createSequentialIdGenerator(`circuit:${schematic.name}`);
  const changes: EntityChange[] = [];
  let z = 0;

  // Seiten
  const pageIds = new Map<string, EntityId>();
  schematic.pages.forEach((p, i) => {
    if (pageIds.has(p.ref)) fail(`page ${p.ref}: duplicate`);
    const page: Page = {
      id: gen(),
      kind: 'schematic',
      functionNodeId: null,
      locationNodeId: null,
      number: i + 1,
      title: p.title,
      format: p.format,
      orientation: p.orientation,
      templateId: BuiltinIds.defaultTitleBlockTemplate,
      gridSize: null,
      fieldValues: {},
    };
    pageIds.set(p.ref, page.id);
    changes.push({ kind: 'page', id: page.id, before: null, after: page });
  });
  const pageId = (ref: string, what: string): EntityId =>
    pageIds.get(ref) ?? fail(`${what}: unknown page ${ref}`);

  // Projektsymbole (Reihenfolge des ersten Auftretens)
  const projectSymbols = new Map<string, ProjectSymbol>();
  for (const d of devices) {
    for (const s of d.symbols) {
      if (projectSymbols.has(s.key)) continue;
      const definition: SymbolDefinition =
        source.symbolByKey(s.key) ?? fail(`${s.ref}: unknown symbol ${s.key}`);
      const ps: ProjectSymbol = {
        id: gen(),
        libraryId: source.libraryId,
        libraryVersion: source.libraryVersion,
        connectionGrid: source.connectionGrid,
        definition,
      };
      projectSymbols.set(s.key, ps);
      changes.push({ kind: 'projectSymbol', id: ps.id, before: null, after: ps });
    }
  }

  // Betriebsmittel
  const symbolRefs = new Map<string, { key: string; deviceId: EntityId; role: DeviceRole }>();
  for (const d of devices) {
    const device: Device = {
      id: gen(),
      functionNodeId: null,
      locationNodeId: null,
      productCode: d.productCode,
      description: d.description,
      properties: {},
    };
    changes.push({ kind: 'device', id: device.id, before: null, after: device });
    for (const s of d.symbols) {
      if (symbolRefs.has(s.ref)) fail(`symbol ref ${s.ref}: duplicate`);
      symbolRefs.set(s.ref, { key: s.key, deviceId: device.id, role: s.role });
    }
  }

  // Instanzen
  const instances = new Map<string, SymbolInstanceObject>();
  for (const p of schematic.placements) {
    const info = symbolRefs.get(p.ref) ?? fail(`placement ${p.ref}: unknown ref`);
    if (instances.has(p.ref)) fail(`placement ${p.ref}: duplicate`);
    const ps = projectSymbols.get(info.key) ?? fail(`placement ${p.ref}: unknown symbol`);
    const inst: SymbolInstanceObject = {
      id: gen(),
      pageId: pageId(p.page, `placement ${p.ref}`),
      layerId: BuiltinIds.layers.symbols,
      z: z++,
      kind: 'symbol',
      symbolId: ps.id,
      deviceId: info.deviceId,
      role: info.role,
      position: p.position,
      rotation: p.rotation,
      mirrored: p.mirrored,
      connectionNames: p.connectionNames ?? {},
      textPlacements: {},
    };
    instances.set(p.ref, inst);
    changes.push({ kind: 'pageObject', id: inst.id, before: null, after: inst });
  }
  for (const ref of symbolRefs.keys()) if (!instances.has(ref)) fail(`symbol ${ref}: not placed`);

  // Potenziale
  const potentials = new Map<string, PotentialDefinition>();
  for (const p of schematic.potentials) {
    if (potentials.has(p.name)) fail(`potential ${p.name}: duplicate`);
    const def: PotentialDefinition = {
      id: gen(),
      name: p.name,
      type: p.type,
      voltage: '',
      description: '',
      defaultColor: p.defaultColor,
      defaultCrossSection: null,
    };
    potentials.set(p.name, def);
    changes.push({ kind: 'potential', id: def.id, before: null, after: def });
  }

  // Knoten und Verbinder
  const anchors = new Map<string, PageObject>();
  const addAnchor = (ref: string, o: PageObject): void => {
    if (anchors.has(ref) || ref.includes(':') || ref.startsWith('@'))
      fail(`anchor ${ref}: bad ref`);
    anchors.set(ref, o);
    changes.push({ kind: 'pageObject', id: o.id, before: null, after: o });
  };
  for (const j of schematic.junctions) {
    const o: JunctionObject = {
      id: gen(),
      pageId: pageId(j.page, `junction ${j.ref}`),
      layerId: BuiltinIds.layers.wires,
      z: z++,
      kind: 'junction',
      position: j.position,
      style: j.style,
    };
    addAnchor(j.ref, o);
  }
  for (const c of schematic.potentialConnectors) {
    const pot = potentials.get(c.potential) ?? fail(`connector ${c.ref}: unknown potential`);
    const o: PotentialConnectorObject = {
      id: gen(),
      pageId: pageId(c.page, `connector ${c.ref}`),
      layerId: BuiltinIds.layers.connectors,
      z: z++,
      kind: 'potentialConnector',
      position: c.position,
      potentialId: pot.id,
      direction: c.direction,
      label: null,
    };
    addAnchor(c.ref, o);
  }
  for (const c of schematic.continuations) {
    const o: ContinuationObject = {
      id: gen(),
      pageId: pageId(c.page, `continuation ${c.ref}`),
      layerId: BuiltinIds.layers.connectors,
      z: z++,
      kind: 'continuation',
      position: c.position,
      name: c.name,
      direction: c.direction,
      label: null,
    };
    addAnchor(c.ref, o);
  }

  // Leitungen
  const end = (text: string, what: string): WireEnd => {
    if (text.startsWith('@')) {
      const m = /^@(-?\d+),(-?\d+)$/.exec(text) ?? fail(`${what}: bad free end ${text}`);
      return { type: 'free', point: { x: Number(m[1]), y: Number(m[2]) } };
    }
    const colon = text.lastIndexOf(':');
    if (colon >= 0) {
      const ref = text.slice(0, colon);
      const name = text.slice(colon + 1);
      const inst = instances.get(ref) ?? fail(`${what}: unknown ref ${text}`);
      const info = symbolRefs.get(ref) ?? fail(`${what}: unknown ref ${text}`);
      const def = projectSymbols.get(info.key)?.definition;
      const c =
        def?.connections.find((x) => (inst.connectionNames[x.id] ?? x.defaultName) === name) ??
        fail(`${what}: unknown connection ${text}`);
      return { type: 'connection', objectId: inst.id, connectionId: c.id };
    }
    const o = anchors.get(text) ?? fail(`${what}: unknown anchor ${text}`);
    return o.kind === 'junction'
      ? { type: 'junction', objectId: o.id }
      : { type: 'connector', objectId: o.id };
  };
  schematic.wires.forEach((w, i) => {
    const what = `wire[${String(i)}] ${w.from} -> ${w.to}`;
    const number = w.number ?? '';
    const o: WireObject = {
      id: gen(),
      pageId: pageId(w.page, what),
      layerId: BuiltinIds.layers.wires,
      z: z++,
      kind: 'wire',
      from: end(w.from, what),
      to: end(w.to, what),
      vertices: w.vertices,
      routing: 'manual',
      attributes: {
        number,
        numberSource: number === '' ? 'none' : 'manual',
        crossSection: w.crossSection ?? null,
        color: w.color ?? null,
      },
      stroke: { color: null, width: null, lineType: null },
      label: null,
    };
    changes.push({ kind: 'pageObject', id: o.id, before: null, after: o });
  });

  const empty = createDocumentState(buildEmptySnapshot({ sessionId: `circuit:${schematic.name}` }));
  if (!empty.ok) return empty;
  const applied = applyChangeSet(empty.value, { changes });
  if (!applied.ok) return asValidation(applied);
  return applied;
}

function asValidation<T>(r: EcadResult<T> & { ok: false }): EcadResult<never> {
  return err(
    ecadError(
      'VALIDATION_FAILED',
      undefined,
      `${r.error.code}: ${r.error.detail ?? ''} ${JSON.stringify(r.error.params ?? {})}`,
    ),
  );
}
