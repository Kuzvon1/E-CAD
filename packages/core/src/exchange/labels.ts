import type { EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import { StructureAspects } from '../contracts/document';
import type { EntityId, PageKind, StructureNode } from '../contracts/document';
import type { DeviceTreeNode } from '../contracts/inspector';
import type {
  BuildLabelExchange,
  CreateLabelImportCommand,
  LabelEntry,
  LabelEntryKind,
  LabelFileEntry,
  LabelImportItem,
  LabelImportPlan,
  PlanLabelImport,
} from '../contracts/labelExchange';
import type { Language } from '../contracts/project';
import { ValidationFailure } from '../model/primitives';
import { checkStripEntry } from '../model/terminalCableValidate';
import { checkDevice, checkPage, checkStructureNode } from '../model/validate';
import { buildDeviceTree } from '../navigator/tree';
import { ok } from '../result';
import {
  comparePageKeys,
  formatDesignation,
  formatPageDesignation,
  pageSortKey,
} from '../rules/designation';
import { createDeviceDesignationFormatter } from '../rules/deviceDesignation';
import { listStripDevices } from '../terminalCable/queries';
import { getOrderedPages, structureChain } from '../titleblock/pageOrder';

/**
 * Beschriftungen für den Excel-Roundtrip (ADR 0053): Schlüssel ist die ID, gelöscht wird nie. Geprüft wird mit
 * den Prüfungen der Entitäten, die auch die Befehle verwenden.
 */

const PageKindNames: Readonly<Record<Language, Readonly<Record<PageKind, string>>>> = {
  de: {
    schematic: 'Schaltplan',
    cover: 'Deckblatt',
    overview: 'Übersicht',
    cabinetLayout: 'Schaltschrankaufbau',
    singleLine: 'Übersichtsplan (einpolig)',
    fluid: 'Fluidplan',
    process: 'Fließbild',
  },
  en: {
    schematic: 'Schematic',
    cover: 'Cover',
    overview: 'Overview',
    cabinetLayout: 'Cabinet layout',
    singleLine: 'Single-line diagram',
    fluid: 'Fluid power diagram',
    process: 'Process flow diagram',
  },
};

const Words = {
  de: { function: 'Funktion', location: 'Ort', before: 'vor', atEnd: 'am Ende' },
  en: { function: 'Function', location: 'Location', before: 'before', atEnd: 'at end' },
} as const;

/** Alle fünf Felder sind einzeilig: keine Steuerzeichen (auch kein Umbruch) und keine halben Ersatzpaare. */
const ForbiddenChars = /[\p{Cc}\p{Cs}\ufffe\uffff]/u;

const pageLabel = (state: DocumentState, pageId: EntityId): string => {
  const p = state.pages.get(pageId);
  if (p === undefined) return '';
  return formatPageDesignation(
    structureChain(state, p.functionNodeId).map((n) => n.code),
    structureChain(state, p.locationNodeId).map((n) => n.code),
    p.number,
    state.settings.designationStyle,
  );
};

const nodeLabel = (state: DocumentState, nodeId: EntityId): string =>
  formatDesignation(
    structureChain(state, nodeId).map((n) => ({ aspect: n.aspect, code: n.code })),
    state.settings.designationStyle,
  );

/** Betriebsmittel in der Reihenfolge des Navigators (nach Funktion und Ort gruppiert). */
function deviceEntries(state: DocumentState, language: Language): LabelEntry[] {
  const format = createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
  );
  const out: LabelEntry[] = [];
  const walk = (node: DeviceTreeNode): void => {
    if (node.type === 'structure') {
      node.children.forEach(walk);
      return;
    }
    const d = state.devices.get(node.deviceId);
    if (d === undefined) return;
    out.push({
      kind: 'device',
      id: d.id,
      designation: format(d, { mode: 'full' }),
      info:
        d.locationNodeId === null
          ? ''
          : (state.structureNodes.get(d.locationNodeId)?.description ?? ''),
      text: d.description,
    });
  };
  buildDeviceTree(state, {
    grouping: 'structure',
    filter: '',
    language,
    formatDesignation: format,
    formatPageLabel: (id) => pageLabel(state, id),
  }).forEach(walk);
  return out;
}

/** Klemmen/Pins und Gruppenschilder: Leisten nach Kennzeichen, darin die Reihenfolge der Leiste. */
function stripEntries(
  state: DocumentState,
  language: Language,
): { terminal: LabelEntry[]; groupMarker: LabelEntry[] } {
  const format = createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
  );
  const terminal: LabelEntry[] = [];
  const groupMarker: LabelEntry[] = [];
  const words = Words[language];
  for (const { strip, device } of listStripDevices(state)) {
    const label = format(device, { mode: 'full' });
    /** Schilder, die auf die nächste Klemme warten. */
    let open: { readonly id: EntityId; readonly text: string }[] = [];
    const flush = (info: string): void => {
      for (const m of open) {
        groupMarker.push({
          kind: 'groupMarker',
          id: m.id,
          designation: label,
          info,
          text: m.text,
        });
      }
      open = [];
    };
    for (const id of state.getStripEntryIds(strip.id)) {
      const e = state.stripEntries.get(id);
      if (e === undefined) continue;
      if (e.kind === 'accessory') {
        if (e.accessory === 'groupMarker') open.push({ id: e.id, text: e.label });
        continue;
      }
      flush(`${words.before} ${label}:${e.name}`);
      terminal.push({
        kind: 'terminal',
        id: e.id,
        designation: `${label}:${e.name}`,
        info: device.description,
        text: e.description,
      });
    }
    flush(words.atEnd);
  }
  return { terminal, groupMarker };
}

function pageEntries(state: DocumentState, language: Language): LabelEntry[] {
  return getOrderedPages(state).map((p) => ({
    kind: 'page',
    id: p.id,
    designation: pageLabel(state, p.id),
    info: PageKindNames[language][p.kind],
    text: p.title,
  }));
}

/** Strukturknoten: erst Funktionen, dann Orte, als Baum in der Code-Ordnung des Seitenbaums. */
function structureEntries(state: DocumentState, language: Language): LabelEntry[] {
  const sorted = [...state.structureNodes.values()].sort(
    (a, b) =>
      comparePageKeys(pageSortKey([a.code], [], 0), pageSortKey([b.code], [], 0)) ||
      (a.id < b.id ? -1 : 1),
  );
  const children = new Map<EntityId | null, StructureNode[]>();
  for (const n of sorted) {
    const list = children.get(n.parentId);
    if (list === undefined) children.set(n.parentId, [n]);
    else list.push(n);
  }
  const out: LabelEntry[] = [];
  const walk = (n: StructureNode): void => {
    out.push({
      kind: 'structure',
      id: n.id,
      designation: nodeLabel(state, n.id),
      info: Words[language][n.aspect],
      text: n.description,
    });
    children.get(n.id)?.forEach(walk);
  };
  for (const aspect of StructureAspects) {
    children
      .get(null)
      ?.filter((n) => n.aspect === aspect)
      .forEach(walk);
  }
  return out;
}

/** Contract `BuildLabelExchange`. */
export const buildLabelExchange: BuildLabelExchange = (state, language) => {
  const strips = stripEntries(state, language);
  return {
    entries: [
      ...deviceEntries(state, language),
      ...strips.terminal,
      ...strips.groupMarker,
      ...pageEntries(state, language),
      ...structureEntries(state, language),
    ],
  };
};

interface Target {
  readonly text: string;
  readonly designation: string;
  /** Änderung mit neuem Text; wirft `ValidationFailure`, wenn er nicht erlaubt ist. */
  change(text: string): EntityChange;
}

/** Die Entität zu Art und ID, falls es sie (noch) gibt. */
function target(state: DocumentState, kind: LabelEntryKind, id: EntityId): Target | undefined {
  const format = createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
  );
  switch (kind) {
    case 'device': {
      const before = state.devices.get(id);
      return (
        before && {
          text: before.description,
          designation: format(before, { mode: 'full' }),
          change(description) {
            const after = { ...before, description };
            checkDevice(after);
            return { kind: 'device', id, before, after };
          },
        }
      );
    }
    case 'terminal':
    case 'groupMarker': {
      const before = state.stripEntries.get(id);
      if (before === undefined) return undefined;
      const marker = before.kind === 'accessory' && before.accessory === 'groupMarker';
      if (kind === 'groupMarker' ? !marker : before.kind === 'accessory') return undefined;
      const strip = state.terminalStrips.get(before.stripId);
      const device = strip && state.devices.get(strip.deviceId);
      const label = device === undefined ? '' : format(device, { mode: 'full' });
      return {
        text: before.kind === 'accessory' ? before.label : before.description,
        designation: before.kind === 'accessory' ? label : `${label}:${before.name}`,
        change(text) {
          const after =
            before.kind === 'accessory'
              ? { ...before, label: text }
              : { ...before, description: text };
          checkStripEntry(after);
          return { kind: 'stripEntry', id, before, after };
        },
      };
    }
    case 'page': {
      const before = state.pages.get(id);
      return (
        before && {
          text: before.title,
          designation: pageLabel(state, id),
          change(title) {
            const after = { ...before, title };
            checkPage(after);
            return { kind: 'page', id, before, after };
          },
        }
      );
    }
    case 'structure': {
      const before = state.structureNodes.get(id);
      return (
        before && {
          text: before.description,
          designation: nodeLabel(state, id),
          change(description) {
            const after = { ...before, description };
            checkStructureNode(after);
            return { kind: 'structureNode', id, before, after };
          },
        }
      );
    }
  }
}

interface Analysis {
  readonly plan: LabelImportPlan;
  /** Je Eintrag der Vorschau mit `update` oder `conflict`. */
  readonly changes: ReadonlyMap<LabelImportItem, EntityChange>;
}

function analyse(state: DocumentState, entries: readonly LabelFileEntry[]): Analysis {
  const items: LabelImportItem[] = [];
  const changes = new Map<LabelImportItem, EntityChange>();
  const seen = new Set<string>();
  let unchangedCount = 0;
  for (const e of entries) {
    const found = target(state, e.kind, e.id);
    const item = (action: LabelImportItem['action']): LabelImportItem => {
      const out: LabelImportItem = {
        action,
        kind: e.kind,
        id: e.id,
        designation: found?.designation ?? e.designation,
        before: found?.text ?? '',
        after: e.text,
        sheet: e.sheet,
        row: e.row,
      };
      items.push(out);
      return out;
    };
    // Je Entität höchstens eine Änderung: eine zweite Zeile mit derselben ID ist ungültig.
    const key = `${e.kind}\u0000${e.id}`;
    if (seen.has(key)) {
      item('invalid');
      continue;
    }
    seen.add(key);
    if (found === undefined) {
      item('missing');
      continue;
    }
    // In der Datei nicht bearbeitet oder schon im Projekt: nichts zu tun.
    if (e.text === found.text || e.text === e.exported) {
      unchangedCount++;
      continue;
    }
    let change: EntityChange | null = null;
    if (!ForbiddenChars.test(e.text)) {
      try {
        change = found.change(e.text);
      } catch (error) {
        if (!(error instanceof ValidationFailure)) throw error;
      }
    }
    if (change === null) item('invalid');
    else changes.set(item(found.text === e.exported ? 'update' : 'conflict'), change);
  }
  return { plan: { items, unchangedCount }, changes };
}

/** Contract `PlanLabelImport`. */
export const planLabelImport: PlanLabelImport = (state, entries) => analyse(state, entries).plan;

/** Contract `CreateLabelImportCommand`: ein Undo-Schritt. */
export const createLabelImportCommand: CreateLabelImportCommand = (entries, options) => ({
  labelKey: 'commands.importLabels',
  prepare({ state }) {
    const overwrite = new Set(options.overwriteConflictIds);
    const out: EntityChange[] = [];
    for (const [item, change] of analyse(state, entries).changes) {
      if (item.action === 'update' || overwrite.has(item.id)) out.push(change);
    }
    return ok({ changes: out });
  },
});
