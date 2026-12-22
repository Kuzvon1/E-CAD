/**
 * Strukturprüfer für unsere AutomationML-Ausgabe, nur für Tests (ADR 0056): CAEX 3.0 (eigenes Profil, mit
 * Namensraum) und CAEX 2.15 (AR APC, ohne Namensraum, ADR 0057).
 *
 * KEINE vollständige Schemavalidierung: Die Regeln sind in eigenen Worten formuliert, decken nur die
 * Elemente ab, die der Schreiber erzeugt, und wurden nicht maschinell gegen das Schema abgeglichen. Grundlage:
 * die in ADR 0042 („Belegt“) und ADR 0056 festgehaltenen Angaben zum CAEX-3.0-Schema
 * <https://github.com/AutomationML/automationml-python/blob/main/schemas/caex/CAEX_ClassModel_V.3.0.xsd>
 * (gelesen für die ADRs am 2026-12-22; weder die Datei noch Teile davon liegen im Repo). Die Kopfangaben
 * (`Version` vor den Kindern) und die Folge in `Attribute` und `RoleClass` folgen dem allgemeinen Aufbau von
 * CAEX und sind dort nicht einzeln belegt.
 *
 * Die Regeln für 2.15 sind ebenfalls in eigenen Worten formuliert: Aufbau des Kopfes und der Elemente wie in der
 * veröffentlichten Bibliothek zur AR APC 1.4.0 (gelesen, nicht im Repo), Reihenfolge darüber hinaus aus
 * allgemeinem Wissen über CAEX 2.15, nicht gegen das Schema geprüft (ADR 0057, „Nicht belegt“).
 */
import { attrValue, parseXml } from '../src/import/xml';
import type { XmlElement } from '../src/import/xml';

const Namespace = 'http://www.dke.de/CAEX';
const Many = Number.POSITIVE_INFINITY;

interface Rule {
  /** Pflichtattribute. */
  readonly required: readonly string[];
  readonly optional?: readonly string[];
  /** Erlaubte Kinder in ihrer Reihenfolge: Name, Mindest- und Höchstzahl. */
  readonly children?: readonly (readonly [string, number, number])[];
  /** Darf Text enthalten (dann keine Kinder). */
  readonly text?: boolean;
}

const leaf = (required: readonly string[]): Rule => ({ required });
const textOnly: Rule = { required: [], text: true };

const Rules: Readonly<Record<string, Rule>> = {
  CAEXFile: {
    required: ['SchemaVersion', 'FileName'],
    children: [
      ['SuperiorStandardVersion', 0, Many],
      ['SourceDocumentInformation', 1, Many],
      ['ExternalReference', 0, Many],
      ['InstanceHierarchy', 0, Many],
      ['RoleClassLib', 0, Many],
    ],
  },
  SuperiorStandardVersion: textOnly,
  SourceDocumentInformation: leaf([
    'OriginName',
    'OriginID',
    'OriginVersion',
    'LastWritingDateTime',
  ]),
  ExternalReference: leaf(['Path', 'Alias']),
  InstanceHierarchy: { required: ['Name'], children: [['InternalElement', 0, Many]] },
  InternalElement: {
    required: ['Name', 'ID'],
    children: [
      ['Attribute', 0, Many],
      ['InternalElement', 0, Many],
      ['RoleRequirements', 0, Many],
    ],
  },
  Attribute: {
    required: ['Name'],
    optional: ['AttributeDataType'],
    children: [
      ['Value', 0, 1],
      ['Attribute', 0, Many],
    ],
  },
  Value: textOnly,
  Version: textOnly,
  RoleRequirements: leaf(['RefBaseRoleClassPath']),
  RoleClassLib: {
    required: ['Name'],
    children: [
      ['Version', 0, 1],
      ['RoleClass', 0, Many],
    ],
  },
  RoleClass: { required: ['Name'], optional: ['RefBaseClassPath'] },
};

/** Abweichungen von 3.0 in CAEX 2.15. */
const Rules2: Readonly<Record<string, Rule>> = {
  CAEXFile: {
    required: ['FileName', 'SchemaVersion'],
    optional: ['noNamespaceSchemaLocation'],
    children: [
      ['AdditionalInformation', 0, Many],
      ['ExternalReference', 0, Many],
      ['InstanceHierarchy', 0, Many],
    ],
  },
  AdditionalInformation: {
    required: [],
    optional: ['AutomationMLVersion', 'DocumentVersions'],
    children: [
      ['Document', 0, Many],
      ['WriterHeader', 0, 1],
    ],
  },
  Document: leaf(['DocumentIdentifier', 'Version']),
  WriterHeader: {
    required: [],
    children: [
      ['WriterName', 1, 1],
      ['WriterID', 1, 1],
      ['WriterVendor', 1, 1],
      ['WriterVendorURL', 1, 1],
      ['WriterVersion', 1, 1],
      ['WriterRelease', 1, 1],
      ['LastWritingDateTime', 1, 1],
      ['WriterProjectTitle', 1, 1],
      ['WriterProjectID', 1, 1],
    ],
  },
  WriterName: textOnly,
  WriterID: textOnly,
  WriterVendor: textOnly,
  WriterVendorURL: textOnly,
  WriterVersion: textOnly,
  WriterRelease: textOnly,
  LastWritingDateTime: textOnly,
  WriterProjectTitle: textOnly,
  WriterProjectID: textOnly,
  ExternalReference: leaf(['Path', 'Alias']),
  InstanceHierarchy: { required: ['Name'], children: [['InternalElement', 0, Many]] },
  InternalElement: {
    required: ['Name', 'ID'],
    children: [
      ['Attribute', 0, Many],
      ['ExternalInterface', 0, Many],
      ['InternalElement', 0, Many],
      ['SupportedRoleClass', 0, Many],
      ['InternalLink', 0, Many],
      ['RoleRequirements', 0, 1],
    ],
  },
  ExternalInterface: {
    required: ['Name', 'ID', 'RefBaseClassPath'],
    children: [['Attribute', 0, Many]],
  },
  InternalLink: leaf(['Name', 'RefPartnerSideA', 'RefPartnerSideB']),
  SupportedRoleClass: leaf(['RefRoleClassPath']),
  RoleRequirements: leaf(['RefBaseRoleClassPath']),
  Attribute: {
    required: ['Name'],
    optional: ['AttributeDataType'],
    children: [
      ['Value', 0, 1],
      ['Attribute', 0, Many],
    ],
  },
  Value: textOnly,
};

/** Bibliotheken, auf die Klassenpfade der AR-APC-Ausgabe zeigen dürfen (ohne Alias, AR APC 5.2.8). */
const ApcLibraries = [
  'AutomationProjectConfigurationRoleClassLib',
  'AutomationProjectConfigurationInterfaceClassLib',
  'AutomationProjectConfigurationEthernetRoleClassLib',
  'CommunicationInterfaceClassLib',
];

const Uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;

interface Open {
  readonly name: string;
  /** Index der zuletzt gesehenen Kindregel. */
  position: number;
  readonly counts: Map<string, number>;
  /** Namen der Geschwister, die eindeutig sein müssen. */
  readonly names: Set<string>;
}

/** Liefert alle Regelverstöße (leer = bestanden). */
export function checkCaex(xml: string): string[] {
  const errors: string[] = [];
  const stack: Open[] = [];
  const ids = new Set<string>();
  const aliases = new Set<string>();
  const roleClasses = new Set<string>();
  const roleRefs: string[] = [];
  const baseRefs: string[] = [];
  const classRefs: string[] = [];
  const partners: string[] = [];
  const interfaceKeys = new Set<string>();
  const elementIds: string[] = [];
  let library = '';
  /** Objekt statt Variable: gesetzt wird in der Rückruffunktion. */
  const caex = { second: false };
  let rules = Rules;

  const checkElement = (el: XmlElement): void => {
    const parent = stack.at(-1);
    if (parent === undefined && el.ns === '') {
      caex.second = true;
      rules = Rules2;
    }
    const rule = rules[el.local];
    if (el.ns !== (caex.second ? '' : Namespace)) errors.push(`namespace: ${el.local}`);
    if (rule === undefined) errors.push(`unknownElement: ${el.local}`);
    if (parent === undefined) {
      if (el.local !== 'CAEXFile') errors.push(`root: ${el.local}`);
    } else {
      const allowed = rules[parent.name]?.children ?? [];
      const at = allowed.findIndex(([name]) => name === el.local);
      if (at < 0) {
        errors.push(`childNotAllowed: ${el.local} in ${parent.name}`);
      } else {
        if (at < parent.position) errors.push(`order: ${el.local} in ${parent.name}`);
        parent.position = Math.max(parent.position, at);
        const count = (parent.counts.get(el.local) ?? 0) + 1;
        parent.counts.set(el.local, count);
        if (count > (allowed[at]?.[2] ?? 0)) errors.push(`tooMany: ${el.local} in ${parent.name}`);
      }
    }
    if (rule === undefined) return;
    for (const name of rule.required) {
      if (attrValue(el, name) === undefined) errors.push(`missingAttribute: ${el.local}.${name}`);
    }
    const known = [...rule.required, ...(rule.optional ?? [])];
    for (const a of el.attrs) {
      if (!known.includes(a.local)) errors.push(`unknownAttribute: ${el.local}.${a.local}`);
    }

    const name = attrValue(el, 'Name');
    if (name === '') errors.push(`emptyName: ${el.local}`);
    if (['Attribute', 'RoleClass', 'ExternalInterface'].includes(el.local)) {
      const key = `${el.local}:${name ?? ''}`;
      if (parent?.names.has(key) === true) errors.push(`duplicateName: ${name ?? ''}`);
      parent?.names.add(key);
    }
    switch (el.local) {
      case 'CAEXFile':
        if (attrValue(el, 'SchemaVersion') !== (caex.second ? '2.15' : '3.0')) {
          errors.push('schemaVersion');
        }
        break;
      case 'SourceDocumentInformation':
        if (!DateTime.test(attrValue(el, 'LastWritingDateTime') ?? '')) errors.push('dateTime');
        break;
      case 'ExternalReference': {
        const alias = attrValue(el, 'Alias') ?? '';
        if (aliases.has(alias)) errors.push(`duplicateAlias: ${alias}`);
        aliases.add(alias);
        break;
      }
      case 'InternalElement': {
        const id = attrValue(el, 'ID') ?? '';
        if (!Uuid.test(id)) errors.push(`idForm: ${id}`);
        if (ids.has(id)) errors.push(`duplicateId: ${id}`);
        ids.add(id);
        elementIds.push(id);
        break;
      }
      case 'ExternalInterface': {
        const id = attrValue(el, 'ID') ?? '';
        if (!Uuid.test(id)) errors.push(`idForm: ${id}`);
        if (ids.has(id)) errors.push(`duplicateId: ${id}`);
        ids.add(id);
        interfaceKeys.add(`${elementIds.at(-1) ?? ''}:${name ?? ''}`);
        classRefs.push(attrValue(el, 'RefBaseClassPath') ?? '');
        break;
      }
      case 'InternalLink':
        partners.push(attrValue(el, 'RefPartnerSideA') ?? '');
        partners.push(attrValue(el, 'RefPartnerSideB') ?? '');
        break;
      case 'SupportedRoleClass':
        classRefs.push(attrValue(el, 'RefRoleClassPath') ?? '');
        break;
      case 'LastWritingDateTime':
        break;
      case 'RoleClassLib':
        library = name ?? '';
        break;
      case 'RoleClass': {
        roleClasses.add(`${library}/${name ?? ''}`);
        const base = attrValue(el, 'RefBaseClassPath');
        if (base !== undefined) baseRefs.push(base);
        break;
      }
      case 'RoleRequirements':
        roleRefs.push(attrValue(el, 'RefBaseRoleClassPath') ?? '');
        break;
      default:
    }
  };

  parseXml(xml, {
    start(el) {
      checkElement(el);
      stack.push({ name: el.local, position: 0, counts: new Map(), names: new Set() });
    },
    end(el) {
      const open = stack.pop();
      if (open === undefined) return;
      for (const [name, min] of rules[el.local]?.children ?? []) {
        if ((open.counts.get(name) ?? 0) < min) errors.push(`missingChild: ${name} in ${el.local}`);
      }
    },
    text(chunk) {
      const open = stack.at(-1);
      if (chunk.trim() !== '' && open !== undefined && rules[open.name]?.text !== true) {
        errors.push(`textNotAllowed: ${open.name}`);
      }
    },
  });

  if (caex.second) {
    for (const ref of [...roleRefs, ...classRefs]) {
      if (!ApcLibraries.includes(ref.split('/')[0] ?? '')) errors.push(`unresolvedClass: ${ref}`);
    }
    for (const side of partners) {
      const key = side.replace(/^\[([^\]]*)\]:\[([\s\S]*)\]$/, '$1:$2').replace(/\\([[\]])/g, '$1');
      if (!interfaceKeys.has(key)) errors.push(`unresolvedPartner: ${side}`);
    }
    return errors;
  }
  // Verweise: eigene Klassen müssen vorhanden sein, fremde über einen erklärten Alias.
  for (const ref of roleRefs) {
    if (!roleClasses.has(ref)) errors.push(`unresolvedRole: ${ref}`);
  }
  for (const ref of baseRefs) {
    const at = ref.indexOf('@');
    if (at < 0 ? !roleClasses.has(ref) : !aliases.has(ref.slice(0, at))) {
      errors.push(`unresolvedBase: ${ref}`);
    }
  }
  return errors;
}
