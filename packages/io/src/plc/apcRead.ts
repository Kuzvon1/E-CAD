/**
 * AutomationML-Leser für beide Profile (Contract `ReadPlcAmlAny`, ADR 0057). Fremde Dateien sind nicht
 * vertrauenswürdig: enger Tokenizer (keine DTD, keine Entitäten), Mengen- und Tiefengrenzen, Verweise nur über
 * Tabellen (keine Verfolgung von Ketten), `ExternalReference` wird nie geladen, nie eine Ausnahme.
 */
import type {
  PlcAmlReadOutcome,
  PlcApcChannel,
  PlcApcDevice,
  PlcApcIoType,
  PlcApcModel,
  PlcApcModule,
  PlcApcNode,
  PlcApcSubnet,
  PlcApcTag,
  ReadPlcAmlAny,
} from '@ecad/core';
import {
  PlcAmlNames,
  PlcApcLimits,
  PlcApcNames,
  PlcExchangeLimits,
  PlcLimits,
  validatePlcApc,
} from '@ecad/core';
import { fail, guarded } from '../import/failure';
import { decodeUtf8Strict } from '../import/text';
import { attrValue, parseXml } from '../import/xml';
import { CaexNamespace } from './amlNames';
import { readPlcAml } from './amlRead';
import { ApcInterfaces, ApcRoles, role } from './apcNames';
import { moduleRanges, type RangeUnit } from './apcRanges';
import { Problems, fileProblem, problemFromError } from './problems';

const MaxElements = 1_000_000;
/** Längste Kennung; sie geht in den Schlüssel jeder Schnittstelle ein (GUIDs haben 38 Zeichen). */
const MaxIdLength = 200;

interface Node {
  /** Elementname ohne Präfix, z. B. `InternalElement`. */
  readonly tag: string;
  readonly name: string;
  readonly id: string;
  /** `RefBaseClassPath`, `RefBaseRoleClassPath` bzw. `RefRoleClassPath`. */
  readonly ref: string;
  readonly version: string;
  readonly sideA: string;
  readonly sideB: string;
  readonly children: Node[];
  text: string;
}

function parseTree(text: string): { readonly root: Node; readonly namespace: string } {
  let root: Node | undefined;
  let namespace = '';
  const stack: (Node | null)[] = [];
  let count = 0;
  parseXml(text, {
    start(el) {
      if (++count > MaxElements) fail('fileTooLarge', 'too many XML elements');
      const parent = stack.at(-1);
      if (parent === undefined) {
        if (el.local !== 'CAEXFile' || (el.ns !== '' && el.ns !== CaexNamespace)) {
          fail('notCaex', 'root element is not a CAEXFile');
        }
        namespace = el.ns;
      } else if (parent === null || el.ns !== namespace) {
        // Fremde Namensräume samt Inhalt überspringen.
        stack.push(null);
        return;
      }
      const node: Node = {
        tag: el.local,
        name: attrValue(el, 'Name') ?? '',
        id: attrValue(el, 'ID') ?? '',
        ref:
          attrValue(el, 'RefBaseClassPath') ??
          attrValue(el, 'RefBaseRoleClassPath') ??
          attrValue(el, 'RefRoleClassPath') ??
          '',
        version: attrValue(el, 'SchemaVersion') ?? '',
        sideA: attrValue(el, 'RefPartnerSideA') ?? '',
        sideB: attrValue(el, 'RefPartnerSideB') ?? '',
        children: [],
        text: '',
      };
      if (parent === undefined) root = node;
      else parent.children.push(node);
      stack.push(node);
    },
    end() {
      stack.pop();
    },
    text(chunk) {
      const top = stack.at(-1);
      if (top?.tag === 'Value') top.text += chunk;
    },
  });
  if (root === undefined) fail('notCaex', 'no CAEXFile element');
  return { root, namespace };
}

/** Klassenpfad ohne Alias und Klammern, ohne Groß-/Kleinschreibung (AR APC 3.2.4). */
function classPath(ref: string): string {
  return ref
    .slice(ref.indexOf('@') + 1)
    .replace(/[[\]]/g, '')
    .trim()
    .toLowerCase();
}

const RoleNames = new Map(Object.values(ApcRoles).map((name) => [role(name).toLowerCase(), name]));
type Role = (typeof ApcRoles)[keyof typeof ApcRoles] | '';

/** Rolle eines Elements aus `RoleRequirements` bzw. `SupportedRoleClass`. */
function roleOf(element: Node): Role {
  for (const tag of ['RoleRequirements', 'SupportedRoleClass']) {
    for (const c of element.children) {
      if (c.tag !== tag) continue;
      const found = RoleNames.get(classPath(c.ref));
      if (found !== undefined) return found;
    }
  }
  return '';
}

type InterfaceKind = 'channel' | 'tag' | 'other';

function interfaceKind(node: Node): InterfaceKind {
  const path = classPath(node.ref);
  if (path === ApcInterfaces.channel.toLowerCase()) return 'channel';
  return path === ApcInterfaces.tag.toLowerCase() ? 'tag' : 'other';
}

const elements = (node: Node): Node[] => node.children.filter((c) => c.tag === 'InternalElement');
const interfaces = (node: Node): Node[] =>
  node.children.filter((c) => c.tag === 'ExternalInterface');

const normalId = (id: string): string => id.replace(/[{}[\]]/g, '').toLowerCase();

/** Eine Seite einer Verbindung → Nachschlageschlüssel (`ID:Name` in CAEX 2.15, sonst ID der Schnittstelle). */
function partnerKey(side: string): string {
  const colon = side.indexOf(':');
  if (colon < 0) return normalId(side);
  let name = side.slice(colon + 1);
  if (name.startsWith('[') && name.endsWith(']')) {
    name = name.slice(1, -1).replace(/\\([[\]])/g, '$1');
  }
  return `${normalId(side.slice(0, colon))}:${name}`;
}

// ---------------------------------------------------------------------------
// Sammelstrukturen
// ---------------------------------------------------------------------------

interface ChannelDraft {
  name: string;
  readonly type: 'digital' | 'analog';
  readonly ioType: PlcApcIoType;
  number: number;
  /** Nummer in der Datei, vor dem Weiterzählen bei Unterbaugruppen. */
  readonly fileNumber: number;
  readonly length: number | null;
  tag: PlcApcTag | null;
}

interface ModuleDraft {
  readonly module: Omit<PlcApcModule, 'addresses' | 'channels'>;
  /** Die Baugruppe mit ihren Unterbaugruppen, Herkunft von Bereichen und Kanälen. */
  readonly unit: RangeUnit;
  readonly channels: ChannelDraft[];
  readonly channelNames: Set<string>;
  readonly channelNumbers: Set<string>;
}

interface DeviceDraft {
  readonly name: string;
  readonly comment: string | undefined;
  controller: DeviceDraft | null;
  readonly modules: ModuleDraft[];
}

interface Endpoint {
  readonly kind: 'subnet' | 'node' | 'interface' | 'ioSystem';
  readonly device: DeviceDraft | null;
  readonly subnet?: SubnetDraft;
  readonly node?: NodeDraft;
}

interface NodeDraft {
  readonly module: ModuleDraft;
  readonly address: string;
  readonly deviceName: string | undefined;
  connected: boolean;
}

interface SubnetDraft {
  readonly name: string;
  readonly type: string;
  readonly nodes: NodeDraft[];
  readonly modules: Set<ModuleDraft>;
}

type Target =
  | { readonly kind: 'channel'; readonly channel: ChannelDraft }
  | { readonly kind: 'tag'; readonly tag: PlcApcTag; used: boolean; ignored: boolean }
  | Endpoint
  | { readonly kind: 'other' };

class Reader {
  private readonly targets = new Map<Node, Target>();
  private readonly lookup = new Map<string, Node>();
  private readonly links: Node[] = [];
  private readonly devices: DeviceDraft[] = [];
  private readonly subnets: SubnetDraft[] = [];
  private readonly nodes: NodeDraft[] = [];
  private ignored = 0;
  private channelCount = 0;
  /** Adressbereiche der laufenden Baugruppe samt Unterbaugruppen. */
  private rangeCount = 0;
  /** Vergebene Baugruppenschlüssel und je Name die nächste freie Nummer. */
  private readonly moduleKeys = new Set<string>();
  private readonly nextKey = new Map<string, number>();

  constructor(private readonly problems: Problems) {}

  private invalid(element: string, attribute: string, value = ''): void {
    this.problems.error(null, 'invalidValue', {
      element: element.slice(0, 120),
      attribute,
      value: value.slice(0, 80),
    });
  }

  /** Mengengrenzen schon beim Sammeln, damit eine große Datei nicht erst am Ende abgelehnt wird. */
  private limit(count: number, max: number, what: string): void {
    if (count >= max) fail('invalidModel', `too many ${what}`);
  }

  private depth(level: number): void {
    if (level > PlcApcLimits.maxDepth) {
      fail('xmlTooDeep', 'folders or device items are nested too deeply', {
        limit: PlcApcLimits.maxDepth,
      });
    }
  }

  /** Attribute eines Elements, Namen ohne Groß-/Kleinschreibung. */
  private attributes(node: Node): Map<string, Node> {
    const out = new Map<string, Node>();
    for (const c of node.children) {
      if (c.tag !== 'Attribute') continue;
      const key = c.name.toLowerCase();
      if (out.has(key)) this.invalid(node.name, c.name);
      out.set(key, c);
    }
    return out;
  }

  private value(attributes: ReadonlyMap<string, Node>, name: string): string | undefined {
    const node = attributes.get(name.toLowerCase());
    if (node === undefined) return undefined;
    return node.children.find((c) => c.tag === 'Value')?.text ?? '';
  }

  private integer(element: string, name: string, value: string): number {
    const text = value.trim();
    if (!/^\+?\d{1,7}$/.test(text)) {
      this.invalid(element, name, value);
      return 0;
    }
    return Number(text);
  }

  private optionalInteger(
    element: string,
    attributes: ReadonlyMap<string, Node>,
    name: string,
  ): number | null {
    const value = this.value(attributes, name);
    return value === undefined || value.trim() === '' ? null : this.integer(element, name, value);
  }

  private required(element: string, attributes: ReadonlyMap<string, Node>, name: string): string {
    const value = this.value(attributes, name);
    if (value === undefined) {
      this.problems.error(null, 'missingAttribute', {
        element: element.slice(0, 120),
        attribute: name,
      });
    }
    return value ?? '';
  }

  private choice<T extends string>(
    element: string,
    attributes: ReadonlyMap<string, Node>,
    name: string,
    choices: readonly T[],
    fallback: T,
  ): T {
    const value = this.required(element, attributes, name);
    const found = choices.find((c) => c === value.trim().toLowerCase());
    if (found === undefined && value !== '') this.invalid(element, name, value);
    return found ?? fallback;
  }

  // --- Verweistabelle ----------------------------------------------------------------------------

  /** Alle Schnittstellen und Verbindungen der Datei; doppelte Kennungen sind ein Fehler. */
  index(root: Node): void {
    const elementIds = new Set<string>();
    const register = (key: string, node: Node): void => {
      if (this.lookup.has(key)) this.invalid(node.name, 'ID', key);
      this.lookup.set(key, node);
    };
    const walk = (node: Node): void => {
      if (node.tag === 'InternalLink') this.links.push(node);
      let elementId = normalId(node.id);
      if (elementId.length > MaxIdLength) {
        this.invalid(node.name, 'ID', elementId);
        elementId = '';
      }
      if (node.tag === 'InternalElement' && elementId !== '') {
        if (elementIds.has(elementId)) this.invalid(node.name, 'ID', node.id);
        elementIds.add(elementId);
      }
      for (const c of node.children) {
        if (c.tag === 'ExternalInterface') {
          if (elementId !== '') register(`${elementId}:${c.name}`, c);
          if (c.id !== '') register(normalId(c.id), c);
        }
        if (c.tag === 'InternalElement' || c.tag === 'InternalLink') walk(c);
      }
    };
    for (const hierarchy of root.children) {
      if (hierarchy.tag === 'InstanceHierarchy') walk(hierarchy);
    }
  }

  private endpoint(node: Node, target: Endpoint): void {
    for (const i of interfaces(node)) this.targets.set(i, target);
  }

  // --- Projekt, Geräte ---------------------------------------------------------------------------

  project(project: Node): void {
    const walk = (node: Node, level: number): void => {
      this.depth(level);
      for (const e of elements(node)) {
        const kind = roleOf(e);
        if (kind === ApcRoles.folder) walk(e, level + 1);
        else if (kind === ApcRoles.device) this.device(e);
        else if (kind === ApcRoles.subnet) this.subnet(e);
        else this.ignored++;
      }
    };
    walk(project, 0);
  }

  private subnet(element: Node): void {
    const a = this.attributes(element);
    const subnet: SubnetDraft = {
      name: element.name,
      type: this.value(a, 'Type') ?? '',
      nodes: [],
      modules: new Set(),
    };
    this.limit(this.subnets.length, PlcLimits.maxNetworks, 'subnets');
    this.subnets.push(subnet);
    this.endpoint(element, { kind: 'subnet', device: null, subnet });
  }

  /**
   * Baugruppenträger: Typkennung `System:Rack…` oder, direkt im Gerät, ein Element ohne Kanäle und Adressen mit
   * steckbaren Baugruppen. In einem Träger ist ein solches Element eine Baugruppe mit Unterbaugruppen.
   */
  private isRack(element: Node, inDevice: boolean): boolean {
    const a = this.attributes(element);
    const type = this.value(a, 'TypeIdentifier')?.trim().toLowerCase() ?? '';
    if (type.startsWith('system:rack')) return true;
    if (!inDevice) return false;
    const itemType = this.value(a, 'DeviceItemType')?.trim().toLowerCase();
    if (itemType === 'cpu' || itemType === 'headmodule' || a.has('address')) return false;
    if (interfaces(element).some((i) => interfaceKind(i) === 'channel')) return false;
    const children = elements(element);
    if (children.some((c) => roleOf(c) === ApcRoles.tagTable)) return false;
    return children.some((c) => {
      if (roleOf(c) !== ApcRoles.deviceItem) return false;
      const ca = this.attributes(c);
      return ca.has('positionnumber') && this.value(ca, 'BuiltIn')?.trim().toLowerCase() !== 'true';
    });
  }

  private device(element: Node): void {
    const a = this.attributes(element);
    const device: DeviceDraft = {
      name: element.name,
      comment: this.value(a, 'Comment'),
      controller: null,
      modules: [],
    };
    this.limit(this.devices.length, PlcLimits.maxStations, 'devices');
    this.devices.push(device);
    const items = (node: Node, rack: number, level: number): void => {
      this.depth(level);
      for (const e of elements(node)) {
        if (roleOf(e) !== ApcRoles.deviceItem) {
          this.ignored++;
        } else if (this.isRack(e, level === 0)) {
          const ra = this.attributes(e);
          items(e, this.optionalInteger(e.name, ra, 'PositionNumber') ?? 0, level + 1);
        } else {
          this.module(device, e, rack);
        }
      }
    };
    items(element, 0, 0);
    // Baugruppen je Träger zusammenhalten (stabil).
    const order = [...new Set(device.modules.map((m) => m.module.rack))];
    device.modules.sort((x, y) => order.indexOf(x.module.rack) - order.indexOf(y.module.rack));
  }

  private module(device: DeviceDraft, element: Node, rack: number): void {
    const a = this.attributes(element);
    const itemType = this.value(a, 'DeviceItemType')?.trim().toLowerCase();
    this.limit(this.moduleKeys.size, PlcLimits.maxModules, 'device items');
    let key = element.name;
    let i = this.nextKey.get(element.name) ?? 2;
    while (this.moduleKeys.has(key)) key = `${element.name}#${String(i++)}`;
    this.nextKey.set(element.name, i);
    this.moduleKeys.add(key);
    const optional = <K extends string>(field: K, name: string): Partial<Record<K, string>> => {
      const value = this.value(a, name);
      return value === undefined ? {} : ({ [field]: value } as Record<K, string>);
    };
    const draft: ModuleDraft = {
      module: {
        key,
        name: element.name,
        rack,
        slot: this.optionalInteger(element.name, a, 'PositionNumber'),
        itemType: itemType === 'cpu' ? 'cpu' : itemType === 'headmodule' ? 'headModule' : 'other',
        typeIdentifier: this.value(a, 'TypeIdentifier') ?? null,
        ...optional('typeName', 'TypeName'),
        ...optional('manufacturer', 'Manufacturer'),
        ...optional('comment', 'Comment'),
        ...optional('plantDesignation', 'PlantDesignation IEC'),
        ...optional('locationDesignation', 'LocationIdentifier IEC'),
        ...optional('productDesignation', 'ProductDesignation IEC'),
      },
      unit: { position: null, ranges: [], channels: [], children: [] },
      channels: [],
      channelNames: new Set(),
      channelNumbers: new Set(),
    };
    device.modules.push(draft);
    this.rangeCount = 0;
    this.content(device, draft, element, draft.unit, false, 0);
  }

  /** Inhalt einer Baugruppe; Unterbaugruppen zählen zu ihr. */
  private content(
    device: DeviceDraft,
    draft: ModuleDraft,
    element: Node,
    unit: RangeUnit,
    submodule: boolean,
    level: number,
  ): void {
    this.depth(level);
    this.addresses(unit, element);
    // Nummern, die schon vor dieser Unterbaugruppe vergeben waren.
    const shift = submodule ? this.shifts(draft, element) : null;
    for (const i of interfaces(element)) {
      if (interfaceKind(i) !== 'channel') continue;
      this.channel(draft, unit, element, i, shift);
    }
    for (const e of this.byPosition(element)) {
      const kind = roleOf(e);
      if (kind === ApcRoles.communicationInterface) {
        this.communication(device, draft, e);
      } else if (kind === ApcRoles.tagTable || kind === ApcRoles.tagFolder) {
        this.tags(e, false, level + 1);
      } else if (kind === ApcRoles.deviceItem) {
        const builtIn = this.value(this.attributes(e), 'BuiltIn')?.trim().toLowerCase() === 'true';
        const channels = interfaces(e).some((i) => interfaceKind(i) === 'channel');
        if (!builtIn && channels) {
          this.problems.warn(null, 'apcSubmoduleMerged', { element: e.name.slice(0, 120) });
        } else if (!builtIn) {
          this.ignored++;
        }
        const child: RangeUnit = {
          position: this.position(e),
          ranges: [],
          channels: [],
          children: [],
        };
        unit.children.push(child);
        this.content(device, draft, e, child, true, level + 1);
      } else {
        this.ignored++;
      }
    }
  }

  /**
   * Unterbaugruppen zählen oft wieder ab 0: Trifft eine Nummer auf eine vergebene, rücken alle Kanäle dieser Art
   * hinter die höchste. Die Abstände innerhalb der Unterbaugruppe bleiben, gleich in welcher Reihenfolge sie stehen.
   */
  private shifts(draft: ModuleDraft, element: Node): ReadonlyMap<string, number> {
    const out = new Map<string, number>();
    for (const i of interfaces(element)) {
      if (interfaceKind(i) !== 'channel') continue;
      const a = this.attributes(i);
      const text = (name: string): string => this.value(a, name)?.trim().toLowerCase() ?? '';
      const kind = `${text('Type')}|${text('IoType')}`;
      if (!draft.channelNumbers.has(`${kind}|${String(Number(text('Number')))}`)) continue;
      let highest = -1;
      for (const key of draft.channelNumbers) {
        if (key.startsWith(`${kind}|`))
          highest = Math.max(highest, Number(key.slice(kind.length + 1)));
      }
      out.set(kind, highest + 1);
    }
    return out;
  }

  /** Platz einer Unterbaugruppe; ein unlesbarer Wert zählt als nicht angegeben. */
  private position(element: Node): number | null {
    const text = this.value(this.attributes(element), 'PositionNumber')?.trim() ?? '';
    return /^\+?\d{1,7}$/.test(text) ? Number(text) : null;
  }

  /**
   * Unterelemente nach `PositionNumber`, wenn alle Unterbaugruppen eine eigene nennen, sonst in Dateireihenfolge.
   * So hängt das Weiterzählen nicht an der Reihenfolge der Datei.
   */
  private byPosition(element: Node): Node[] {
    const children = elements(element);
    const items = children.filter((c) => roleOf(c) === ApcRoles.deviceItem);
    const positions = new Map(items.map((c) => [c, this.position(c)]));
    const distinct = new Set(positions.values());
    if (distinct.has(null) || distinct.size !== items.length) return children;
    return [
      ...children.filter((c) => !positions.has(c)),
      ...items.sort((a, b) => (positions.get(a) ?? 0) - (positions.get(b) ?? 0)),
    ];
  }

  private addresses(unit: RangeUnit, element: Node): void {
    const list = this.attributes(element).get('address');
    if (list === undefined) return;
    const entries = list.children.filter((c) => c.tag === 'Attribute');
    this.rangeCount += entries.length;
    if (this.rangeCount > PlcApcLimits.maxAddressesPerModule) {
      this.invalid(element.name, 'Address');
      return;
    }
    for (const entry of entries) {
      const a = this.attributes(entry);
      const start = this.optionalInteger(element.name, a, 'StartAddress');
      // Ein Bereich ohne Anfang sagt nichts aus.
      if (start === null) continue;
      unit.ranges.push({
        ioType: this.choice(element.name, a, 'IoType', ['input', 'output'], 'input'),
        startAddress: start,
        bitOffset: this.optionalInteger(element.name, a, 'BitOffset') ?? 0,
        length: this.optionalInteger(element.name, a, 'Length'),
      });
    }
  }

  private channel(
    draft: ModuleDraft,
    unit: RangeUnit,
    element: Node,
    node: Node,
    shift: ReadonlyMap<string, number> | null,
  ): void {
    this.limit(draft.channels.length, PlcLimits.maxChannelsPerModule, 'channels');
    this.limit(this.channelCount++, PlcLimits.maxModules * 10, 'channels');
    const path = `${element.name}/${node.name}`;
    const a = this.attributes(node);
    const type = this.choice(path, a, 'Type', ['digital', 'analog'], 'digital');
    const ioType = this.choice(path, a, 'IoType', ['input', 'output'], 'input');
    let number = this.integer(path, 'Number', this.required(path, a, 'Number') || '0');
    const length = this.optionalInteger(path, a, 'Length');
    let name = node.name;
    const kind = `${type}|${ioType}`;
    const fileNumber = number;
    number += shift?.get(kind) ?? 0;
    const key = (n: number): string => `${kind}|${String(n)}`;
    if (draft.channelNumbers.has(key(number))) {
      this.problems.error(null, 'duplicateChannel', { element: path.slice(0, 120) });
    } else if (shift !== null) {
      for (let i = 2; draft.channelNames.has(name); i++) name = `${node.name}_${String(i)}`;
    } else if (draft.channelNames.has(name)) {
      this.problems.error(null, 'duplicateChannel', { element: path.slice(0, 120) });
    }
    draft.channelNumbers.add(key(number));
    draft.channelNames.add(name);
    const channel: ChannelDraft = { name, type, ioType, number, fileNumber, length, tag: null };
    draft.channels.push(channel);
    unit.channels.push(channel);
    this.targets.set(node, { kind: 'channel', channel });
  }

  private tags(element: Node, structured: boolean, level: number): void {
    this.depth(level);
    for (const i of interfaces(element)) {
      if (interfaceKind(i) !== 'tag') continue;
      const a = this.attributes(i);
      const io = this.value(a, 'IoType')?.trim().toLowerCase();
      const comment = this.value(a, 'Comment');
      this.targets.set(i, {
        kind: 'tag',
        used: false,
        ignored: structured,
        tag: {
          name: i.name,
          dataType: this.value(a, 'DataType') ?? '',
          ioType: io === 'input' || io === 'output' ? io : null,
          logicalAddress: this.value(a, 'LogicalAddress') ?? '',
          ...(comment === undefined ? {} : { comment }),
        },
      });
    }
    for (const e of elements(element)) {
      const complex = roleOf(e) === ApcRoles.complexTag;
      if (complex && !structured) this.ignored++;
      this.tags(e, structured || complex, level + 1);
    }
  }

  private communication(device: DeviceDraft, module: ModuleDraft, element: Node): void {
    this.endpoint(element, { kind: 'interface', device });
    for (const e of elements(element)) {
      const kind = roleOf(e);
      if (kind === ApcRoles.node) {
        const a = this.attributes(e);
        const deviceName = this.value(a, 'ProfinetDeviceName');
        const node: NodeDraft = {
          module,
          address: this.value(a, 'NetworkAddress') ?? '',
          deviceName,
          connected: false,
        };
        this.limit(this.nodes.length, PlcLimits.maxModules, 'nodes');
        this.nodes.push(node);
        this.endpoint(e, { kind: 'node', device, node });
      } else if (kind === ApcRoles.ioSystem) {
        this.endpoint(e, { kind: 'ioSystem', device });
      } else {
        // Anschlüsse (Ports) und eingebaute Unterelemente bildet ECAD Studio nicht ab.
        this.ignored++;
      }
    }
  }

  // --- Verbindungen ------------------------------------------------------------------------------

  private connect(): void {
    let broken = 0;
    const slaves: [DeviceDraft, DeviceDraft][] = [];
    const seen = new Set<string>();
    for (const link of this.links) {
      const nodes = [link.sideA, link.sideB].map((side) => this.lookup.get(partnerKey(side)));
      const [first, second] = nodes;
      if (first === undefined || second === undefined) {
        broken++;
        continue;
      }
      const a = this.targets.get(first) ?? { kind: 'other' as const };
      const b = this.targets.get(second) ?? { kind: 'other' as const };
      // Die Richtung einer Verbindung ist ohne Bedeutung.
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        if (x.kind === 'channel' && y.kind === 'tag' && !y.ignored) {
          if (x.channel.tag === null) x.channel.tag = y.tag;
          else if (x.channel.tag !== y.tag) this.ignored++;
          y.used = true;
        } else if (x.kind === 'node' && y.kind === 'subnet') {
          const { node } = x;
          const { subnet } = y;
          if (node === undefined || subnet === undefined) continue;
          if (!subnet.modules.has(node.module)) {
            subnet.modules.add(node.module);
            subnet.nodes.push(node);
          } else if (!node.connected) {
            this.ignored++;
          }
          node.connected = true;
        } else if (x.kind === 'interface' && y.kind === 'ioSystem') {
          if (x.device !== null && y.device !== null && x.device !== y.device) {
            const key = `${String(this.devices.indexOf(x.device))}|${String(this.devices.indexOf(y.device))}`;
            if (!seen.has(key)) slaves.push([x.device, y.device]);
            seen.add(key);
          }
        }
      }
    }
    // Höchstens eine Stufe (Kreise und Ketten werden aufgelöst).
    const masters = new Set<DeviceDraft>();
    for (const [slave, master] of slaves) {
      if (slave.controller !== null || masters.has(slave) || master.controller !== null) {
        this.ignored++;
        continue;
      }
      slave.controller = master;
      masters.add(master);
    }
    if (broken > 0) this.problems.warn(null, 'apcBrokenLink', { count: broken });
  }

  finish(projectName: string): PlcApcModel {
    this.connect();
    let loose = 0;
    for (const target of this.targets.values()) {
      if (target.kind === 'tag' && !target.used && !target.ignored) loose++;
    }
    if (loose > 0) this.problems.warn(null, 'apcTagWithoutChannel', { count: loose });
    this.ignored += this.nodes.filter((n) => !n.connected).length;
    if (this.ignored > 0) this.problems.warn(null, 'apcElementIgnored', { count: this.ignored });
    if (this.devices.length === 0) this.problems.error(null, 'apcNoProject');

    const devices: PlcApcDevice[] = this.devices.map((d) => ({
      name: d.name,
      ...(d.comment === undefined ? {} : { comment: d.comment }),
      controller: d.controller?.name ?? null,
      modules: d.modules.map((m) => ({
        ...m.module,
        addresses: moduleRanges(m.unit),
        channels: m.channels.map(({ fileNumber: _, ...c }): PlcApcChannel => c),
      })),
    }));
    const subnets: PlcApcSubnet[] = this.subnets.map((s) => ({
      name: s.name,
      type: s.type,
      nodes: s.nodes.map((n): PlcApcNode => ({
        moduleKey: n.module.module.key,
        address: n.address,
        ...(n.deviceName === undefined ? {} : { deviceName: n.deviceName }),
      })),
    }));
    return { projectName, devices, subnets };
  }
}

/** Alle `AutomationProject` der Instanzhierarchien und ob überhaupt eine Rolle der Empfehlung vorkommt. */
function findProjects(root: Node): { readonly projects: Node[]; readonly anyRole: boolean } {
  const projects: Node[] = [];
  let anyRole = false;
  const walk = (node: Node): void => {
    for (const e of elements(node)) {
      const kind = roleOf(e);
      if (kind !== '') anyRole = true;
      if (kind === ApcRoles.project) projects.push(e);
      else walk(e);
    }
  };
  for (const hierarchy of root.children) {
    if (hierarchy.tag === 'InstanceHierarchy') walk(hierarchy);
  }
  return { projects, anyRole };
}

function readApc(root: Node): PlcAmlReadOutcome {
  const { projects, anyRole } = findProjects(root);
  if (!anyRole) return fileProblem('foreignLibrary') as PlcAmlReadOutcome;
  const [project, ...further] = projects;
  if (project === undefined) {
    return { ok: false, problems: [{ row: null, code: 'apcNoProject', params: {} }] };
  }
  const problems = new Problems();
  if (further.length > 0) problems.warn(null, 'apcFurtherProjects', { count: further.length });
  const reader = new Reader(problems);
  reader.index(root);
  reader.project(project);
  const model = reader.finish(project.name);
  if (problems.failed) return { ok: false, problems: problems.errors };
  const checked = validatePlcApc(model);
  if (!checked.ok) return problemFromError(checked.error, 'invalidModel') as PlcAmlReadOutcome;
  return {
    ok: true,
    value: {
      profile: 'arApc',
      result: { model: checked.value, warnings: problems.warnings },
    },
  };
}

function isOwnProfile(root: Node): boolean {
  return (
    root.children.some((c) => c.tag === 'RoleClassLib' && c.name === PlcAmlNames.roleClassLib) &&
    root.children.some(
      (c) => c.tag === 'InstanceHierarchy' && c.name === PlcAmlNames.instanceHierarchy,
    )
  );
}

export const readPlcAmlAny: ReadPlcAmlAny = (bytes) => {
  if (bytes.length > PlcExchangeLimits.maxFileBytes) {
    return fileProblem('fileTooLarge', {
      limit: PlcExchangeLimits.maxFileBytes,
    }) as PlcAmlReadOutcome;
  }
  const text = decodeUtf8Strict(bytes);
  if (text === null) return fileProblem('notUtf8') as PlcAmlReadOutcome;
  const outcome = guarded((): PlcAmlReadOutcome => {
    const { root, namespace } = parseTree(text);
    if (isOwnProfile(root)) {
      const own = readPlcAml(bytes);
      return own.ok ? { ok: true, value: { profile: 'ecadStudio', result: own.value } } : own;
    }
    // CAEX 2.15 ohne, 3.0 mit Namensraum.
    const expected = namespace === '' ? PlcApcNames.caexSchemaVersion : '3.0';
    if (root.version !== expected) {
      return fileProblem('unsupportedVersion', {
        version: root.version.slice(0, 20),
      }) as PlcAmlReadOutcome;
    }
    return readApc(root);
  });
  return outcome.ok
    ? outcome.value
    : (problemFromError(outcome.error, 'unreadable') as PlcAmlReadOutcome);
};
