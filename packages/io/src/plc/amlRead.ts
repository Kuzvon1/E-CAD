/**
 * AutomationML-Leser (Contract `ReadPlcAml`): nur Dateien mit der eigenen Rollenbibliothek. XML über den
 * engen Tokenizer (keine DTD, keine Entitäten); `ExternalReference` wird nie geladen.
 */
import type {
  PlcExchangeChannel,
  PlcExchangeDesignation,
  PlcExchangeModel,
  PlcExchangeModule,
  PlcExchangeNetwork,
  PlcExchangeStation,
  PlcSignalType,
  ReadPlcAml,
} from '@ecad/core';
import { PlcAmlNames, PlcExchangeLimits, PlcSignalTypes, validatePlcExchange } from '@ecad/core';
import { guarded, fail } from '../import/failure';
import { decodeUtf8Strict } from '../import/text';
import { attrValue, parseXml } from '../import/xml';
import { CaexNamespace, rolePath } from './amlNames';
import { formatExchangeDesignation } from './designation';
import { Problems, fileProblem, problemFromError } from './problems';

/** Obergrenze für den Elementbaum (10 000 Kanäle brauchen rund 250 000 Elemente). */
const MaxElements = 1_000_000;

interface Node {
  readonly name: string;
  /** Attribut `Name`, '' = ohne. */
  readonly label: string;
  readonly role: string;
  readonly version: string;
  readonly children: Node[];
  text: string;
}

function parseTree(text: string): Node {
  let root: Node | undefined;
  const stack: (Node | null)[] = [];
  let count = 0;
  parseXml(text, {
    start(el) {
      if (++count > MaxElements) fail('fileTooLarge', 'too many XML elements');
      const parent = stack.at(-1);
      // Fremde Namensräume samt Inhalt überspringen.
      if (parent === null || (parent !== undefined && el.ns !== CaexNamespace)) {
        stack.push(null);
        return;
      }
      if (parent === undefined && (el.local !== 'CAEXFile' || el.ns !== CaexNamespace)) {
        fail('notCaex', 'root element is not a CAEX 3.0 CAEXFile');
      }
      const node: Node = {
        name: el.local,
        label: attrValue(el, 'Name') ?? '',
        role: attrValue(el, 'RefBaseRoleClassPath') ?? '',
        version: attrValue(el, 'SchemaVersion') ?? '',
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
      if (top?.name === 'Value' || top?.name === 'Version') top.text += chunk;
    },
  });
  if (root === undefined) fail('notCaex', 'no CAEXFile element');
  return root;
}

const child = (node: Node, name: string): Node | undefined =>
  node.children.find((c) => c.name === name);

/** Rolle eines InternalElement ('' = keine der eigenen Rollen). */
function roleOf(element: Node): string {
  const path = child(element, 'RoleRequirements')?.role ?? '';
  return Object.values(PlcAmlNames.roles).find((r) => rolePath(r) === path) ?? '';
}

/** Zugriff auf die Attribute eines Elements; meldet fehlende, doppelte und unbekannte. */
class Attributes {
  private readonly map = new Map<string, Node>();
  private readonly used = new Set<string>();

  constructor(
    element: Node,
    private readonly path: string,
    private readonly problems: Problems,
  ) {
    for (const a of element.children) {
      if (a.name !== 'Attribute') continue;
      if (this.map.has(a.label)) this.invalid(a.label);
      this.map.set(a.label, a);
    }
  }

  invalid(attribute: string, value = ''): void {
    this.problems.error(null, 'invalidValue', {
      element: this.path,
      attribute,
      value: value.slice(0, 80),
    });
  }

  private take(name: string): Node | undefined {
    this.used.add(name);
    return this.map.get(name);
  }

  optional(name: string): string | undefined {
    const node = this.take(name);
    return node === undefined ? undefined : (child(node, 'Value')?.text ?? '');
  }

  required(name: string): string {
    const value = this.optional(name);
    if (value === undefined) {
      this.problems.error(null, 'missingAttribute', { element: this.path, attribute: name });
    }
    return value ?? '';
  }

  integer(name: string, value = this.required(name)): number {
    if (!/^\d{1,6}$/.test(value)) {
      this.invalid(name, value);
      return 0;
    }
    return Number(value);
  }

  list(name: string): string[] {
    const node = this.take(name);
    if (node === undefined) {
      this.problems.error(null, 'missingAttribute', { element: this.path, attribute: name });
      return [];
    }
    return node.children
      .filter((c) => c.name === 'Attribute')
      .map((c, i) => {
        if (c.label !== String(i + 1)) this.invalid(name, c.label);
        return child(c, 'Value')?.text ?? '';
      });
  }

  designation(): PlcExchangeDesignation {
    return {
      functionCodes: this.list('FunctionCodes'),
      locationCodes: this.list('LocationCodes'),
      productCode: this.required('ProductCode'),
    };
  }

  done(): void {
    for (const name of this.map.keys()) {
      if (!this.used.has(name)) {
        this.problems.warn(null, 'unknownAttribute', { element: this.path, attribute: name });
      }
    }
  }
}

function readModel(hierarchy: Node, problems: Problems): PlcExchangeModel {
  const { roles } = PlcAmlNames;
  /** Je Baugruppenkennzeichen: ein zusammengesetzter Schlüssel je Kanal wäre quadratisch. */
  const channelNames = new Map<string, Set<string>>();

  /** InternalElements der erwarteten Rollen; andere werden gemeldet und übergangen. */
  const elements = (parent: Node, path: string, allowed: readonly string[]) => {
    const result: { element: Node; role: string; path: string }[] = [];
    for (const element of parent.children) {
      if (element.name !== 'InternalElement') continue;
      const role = roleOf(element);
      const elementPath = path === '' ? element.label : `${path}/${element.label}`;
      if (allowed.includes(role)) result.push({ element, role, path: elementPath });
      else problems.warn(null, 'unknownElement', { element: elementPath });
    }
    return result;
  };

  const channel = (element: Node, path: string): PlcExchangeChannel => {
    const a = new Attributes(element, path, problems);
    const type = a.required('SignalType');
    if (!(PlcSignalTypes as readonly string[]).includes(type)) a.invalid('SignalType', type);
    const byte = a.optional('Byte');
    const bit = a.optional('Bit');
    if (byte === undefined && bit !== undefined) a.invalid('Bit', bit);
    const result: PlcExchangeChannel = {
      name: element.label,
      signalType: type as PlcSignalType,
      address:
        byte === undefined
          ? null
          : {
              byte: a.integer('Byte', byte),
              bit: bit === undefined ? null : a.integer('Bit', bit),
            },
      tagName: a.required('TagName'),
      comment: a.required('Comment'),
      signal: a.required('Signal'),
      terminals: a.list('Terminals'),
    };
    a.done();
    return result;
  };

  const module = (element: Node, path: string): PlcExchangeModule => {
    const a = new Attributes(element, path, problems);
    const designation = a.designation();
    const description = a.optional('Description');
    const typeLabel = a.optional('TypeLabel');
    const rack = a.integer('Rack');
    const slot = a.integer('Slot');
    a.done();
    const key = formatExchangeDesignation(designation);
    const names = channelNames.get(key) ?? new Set<string>();
    channelNames.set(key, names);
    const channels = elements(element, path, [roles.channel]).map((c) => {
      if (names.has(c.element.label)) {
        problems.error(null, 'duplicateChannel', { element: c.path });
      }
      names.add(c.element.label);
      return channel(c.element, c.path);
    });
    return {
      designation,
      ...(description === undefined ? {} : { description }),
      ...(typeLabel === undefined ? {} : { typeLabel }),
      rack,
      slot,
      channels,
    };
  };

  const stations: PlcExchangeStation[] = [];
  const loose: PlcExchangeModule[] = [];
  const networks: PlcExchangeNetwork[] = [];
  for (const top of elements(hierarchy, '', [roles.station, roles.module, roles.network])) {
    if (top.role === roles.module) {
      loose.push(module(top.element, top.path));
      continue;
    }
    const a = new Attributes(top.element, top.path, problems);
    if (top.role === roles.station) {
      const description = a.optional('Description');
      const controller = a.optional('Controller') ?? null;
      a.done();
      if (top.element.label === '') a.invalid('Name');
      stations.push({
        name: top.element.label,
        ...(description === undefined ? {} : { description }),
        controller,
        modules: elements(top.element, top.path, [roles.module]).map((m) =>
          module(m.element, m.path),
        ),
      });
      continue;
    }
    const protocol = a.required('Protocol');
    const description = a.required('Description');
    a.done();
    networks.push({
      name: top.element.label,
      protocol,
      description,
      nodes: elements(top.element, top.path, [roles.networkNode]).map((n) => {
        const na = new Attributes(n.element, n.path, problems);
        const node = {
          designation: na.designation(),
          address: na.required('Address'),
          nodeName: na.required('NodeName'),
        };
        na.done();
        return node;
      }),
    });
  }
  if (loose.length > 0) stations.push({ name: '', controller: null, modules: loose });
  return { stations, networks };
}

export const readPlcAml: ReadPlcAml = (bytes) => {
  if (bytes.length > PlcExchangeLimits.maxFileBytes) {
    return fileProblem('fileTooLarge', { limit: PlcExchangeLimits.maxFileBytes });
  }
  const text = decodeUtf8Strict(bytes);
  if (text === null) return fileProblem('notUtf8');
  const tree = guarded(() => parseTree(text));
  if (!tree.ok) return problemFromError(tree.error, 'unreadable');
  const root = tree.value;

  const library = root.children.find(
    (c) => c.name === 'RoleClassLib' && c.label === PlcAmlNames.roleClassLib,
  );
  const hierarchies = root.children.filter((c) => c.name === 'InstanceHierarchy');
  const hierarchy = hierarchies.find((c) => c.label === PlcAmlNames.instanceHierarchy);
  if (library === undefined || hierarchy === undefined) return fileProblem('foreignLibrary');
  if (root.version !== PlcAmlNames.caexSchemaVersion) {
    return fileProblem('unsupportedVersion', { version: root.version.slice(0, 20) });
  }
  const libVersion = child(library, 'Version')?.text.trim() ?? '';
  if (libVersion.split('.')[0] !== PlcAmlNames.roleClassLibVersion.split('.')[0]) {
    return fileProblem('unsupportedVersion', { version: libVersion.slice(0, 20) });
  }

  const problems = new Problems();
  for (const other of hierarchies) {
    if (other !== hierarchy) problems.warn(null, 'unknownElement', { element: other.label });
  }
  const model = readModel(hierarchy, problems);
  if (problems.failed) return { ok: false, problems: problems.errors };
  const checked = validatePlcExchange(model);
  if (!checked.ok) return problemFromError(checked.error, 'invalidModel');
  return { ok: true, value: { model: checked.value, warnings: problems.warnings } };
};
