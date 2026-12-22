/**
 * Strukturprüfer für unsere AutomationML-Ausgabe (CAEX 3.0), nur für Tests (ADR 0056).
 *
 * KEINE vollständige Schemavalidierung: Die Regeln sind in eigenen Worten formuliert, decken nur die
 * Elemente ab, die der Schreiber erzeugt, und wurden nicht maschinell gegen das Schema abgeglichen. Grundlage:
 * die in ADR 0042 („Belegt“) und ADR 0056 festgehaltenen Angaben zum CAEX-3.0-Schema
 * <https://github.com/AutomationML/automationml-python/blob/main/schemas/caex/CAEX_ClassModel_V.3.0.xsd>
 * (gelesen für die ADRs am 2026-12-22; weder die Datei noch Teile davon liegen im Repo). Die Kopfangaben
 * (`Version` vor den Kindern) und die Folge in `Attribute` und `RoleClass` folgen dem allgemeinen Aufbau von
 * CAEX und sind dort nicht einzeln belegt.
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
  let library = '';

  const checkElement = (el: XmlElement): void => {
    const rule = Rules[el.local];
    const parent = stack.at(-1);
    if (el.ns !== Namespace) errors.push(`namespace: ${el.local}`);
    if (rule === undefined) errors.push(`unknownElement: ${el.local}`);
    if (parent === undefined) {
      if (el.local !== 'CAEXFile') errors.push(`root: ${el.local}`);
    } else {
      const allowed = Rules[parent.name]?.children ?? [];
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
    if (el.local === 'Attribute' || el.local === 'RoleClass') {
      const key = `${el.local}:${name ?? ''}`;
      if (parent?.names.has(key) === true) errors.push(`duplicateName: ${name ?? ''}`);
      parent?.names.add(key);
    }
    switch (el.local) {
      case 'CAEXFile':
        if (attrValue(el, 'SchemaVersion') !== '3.0') errors.push('schemaVersion');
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
        break;
      }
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
      for (const [name, min] of Rules[el.local]?.children ?? []) {
        if ((open.counts.get(name) ?? 0) < min) errors.push(`missingChild: ${name} in ${el.local}`);
      }
    },
    text(chunk) {
      const open = stack.at(-1);
      if (chunk.trim() !== '' && open !== undefined && Rules[open.name]?.text !== true) {
        errors.push(`textNotAllowed: ${open.name}`);
      }
    },
  });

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
