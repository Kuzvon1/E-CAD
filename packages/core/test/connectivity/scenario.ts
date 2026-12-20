import type {
  Device,
  DocumentState,
  Page,
  PageObject,
  PotentialDefinition,
  PotentialType,
  ProjectSymbol,
  SymbolDefinition,
  SymbolInstanceObject,
  WireAttributes,
  WireEnd,
  WireObject,
} from '../../src/index';
import { BuiltinIds, createDocumentState } from '../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  testProjectSymbol,
} from '../../src/test-support/index';

interface AnchorObject {
  readonly id: string;
  readonly kind: string;
}

/** Kleiner Baukasten für Verbindungs-Testfälle (deterministische IDs). */
export class Scenario {
  private readonly gen: () => string;
  readonly pages: Page[] = [];
  readonly objects: PageObject[] = [];
  readonly devices: Device[] = [];
  readonly symbols = new Map<string, ProjectSymbol>();
  readonly potentials: PotentialDefinition[] = [];
  private z = 0;

  constructor(prefix = 'scenario') {
    this.gen = createSequentialIdGenerator(prefix);
  }

  page(number: number): Page {
    const p: Page = {
      id: this.gen(),
      kind: 'schematic',
      functionNodeId: null,
      locationNodeId: null,
      number,
      title: `Seite ${String(number)}`,
      format: 'A3',
      orientation: 'landscape',
      templateId: BuiltinIds.defaultTitleBlockTemplate,
      gridSize: null,
      fieldValues: {},
    };
    this.pages.push(p);
    return p;
  }

  device(productCode: string): Device {
    const d: Device = {
      id: this.gen(),
      functionNodeId: null,
      locationNodeId: null,
      productCode,
      description: '',
      properties: {},
    };
    this.devices.push(d);
    return d;
  }

  potential(name: string, type: PotentialType = 'L'): PotentialDefinition {
    const p: PotentialDefinition = {
      id: this.gen(),
      name,
      type,
      voltage: '',
      description: '',
      defaultColor: null,
      defaultCrossSection: null,
    };
    this.potentials.push(p);
    return p;
  }

  symbol(
    page: Page,
    definition: SymbolDefinition,
    device: Device | null,
    x: number,
    y: number,
    connectionNames: Record<string, string> = {},
  ): SymbolInstanceObject {
    let ps = this.symbols.get(definition.key);
    if (ps === undefined) {
      ps = testProjectSymbol(definition, this.gen());
      this.symbols.set(definition.key, ps);
    }
    const o: SymbolInstanceObject = {
      id: this.gen(),
      pageId: page.id,
      layerId: BuiltinIds.layers.symbols,
      z: this.z++,
      kind: 'symbol',
      symbolId: ps.id,
      deviceId: device?.id ?? null,
      role: 'secondary',
      position: { x, y },
      rotation: 0,
      mirrored: false,
      connectionNames,
      textPlacements: {},
    };
    this.objects.push(o);
    return o;
  }

  junction(page: Page, x: number, y: number): AnchorObject {
    const o: PageObject = {
      id: this.gen(),
      pageId: page.id,
      layerId: BuiltinIds.layers.wires,
      z: this.z++,
      kind: 'junction',
      position: { x, y },
      style: 'auto',
    };
    this.objects.push(o);
    return o;
  }

  connector(page: Page, potential: PotentialDefinition, x: number, y: number): AnchorObject {
    const o: PageObject = {
      id: this.gen(),
      pageId: page.id,
      layerId: BuiltinIds.layers.connectors,
      z: this.z++,
      kind: 'potentialConnector',
      position: { x, y },
      potentialId: potential.id,
      direction: 'down',
      label: null,
    };
    this.objects.push(o);
    return o;
  }

  continuation(page: Page, name: string, x: number, y: number): AnchorObject {
    const o: PageObject = {
      id: this.gen(),
      pageId: page.id,
      layerId: BuiltinIds.layers.connectors,
      z: this.z++,
      kind: 'continuation',
      position: { x, y },
      name,
      direction: 'right',
      label: null,
    };
    this.objects.push(o);
    return o;
  }

  wire(
    page: Page,
    from: WireEnd,
    to: WireEnd,
    vertices: readonly { x: number; y: number }[] = [],
    attributes: Partial<WireAttributes> = {},
  ): WireObject {
    const o: WireObject = {
      id: this.gen(),
      pageId: page.id,
      layerId: BuiltinIds.layers.wires,
      z: this.z++,
      kind: 'wire',
      from,
      to,
      vertices,
      routing: 'manual',
      attributes: {
        number: '',
        numberSource: 'none',
        crossSection: null,
        color: null,
        ...attributes,
      },
      stroke: { color: null, width: null, lineType: null },
      label: null,
    };
    this.objects.push(o);
    return o;
  }

  state(): DocumentState {
    const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
      [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const r = createDocumentState({
      ...buildEmptySnapshot({ sessionId: 'scenario' }),
      pages: byId(this.pages),
      pageObjects: byId(this.objects),
      devices: byId(this.devices),
      projectSymbols: byId([...this.symbols.values()]),
      potentials: byId(this.potentials),
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value;
  }
}

export const pin = (o: SymbolInstanceObject, connectionId: string): WireEnd => ({
  type: 'connection',
  objectId: o.id,
  connectionId,
});

export const at = (o: AnchorObject): WireEnd =>
  o.kind === 'junction'
    ? { type: 'junction', objectId: o.id }
    : { type: 'connector', objectId: o.id };

export const free = (x: number, y: number): WireEnd => ({ type: 'free', point: { x, y } });
