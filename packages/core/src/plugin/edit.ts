/**
 * Contract `CreatePluginEditCommand` (ADR 0069): alle Operationen eines Aufrufs in EINEM Command. Die Schritte teilen
 * sich einen Entwurf (`ChangeBuilder`), jeder sieht das Ergebnis der vorigen; ein Fehler verwirft alles. Regeln wie in
 * `updateDevice`, `updateWires`, `updateObjects`, `updatePage`, `createPage`, `createObjects` und `deleteObjects`. Die
 * Commands selbst je Schritt auszuführen, kopierte je Schritt den ganzen Zustand (20 000 Schritte: Minuten).
 *
 * `insertMacro` läuft als vorhandener Command: Entwurf davor abschließen und anwenden, Makro auf diesem Stand planen,
 * ChangeSets zusammenfassen, danach ein neuer Entwurf.
 */
import { ChangeBuilder } from '../commands/builder';
import { failResult, isLayerLocked } from '../commands/helpers';
import { reconcileWires, WireDraft } from '../commands/wireSupport';
import type { Command, CommandContext, DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import { BuiltinIds, type EntityId, type Page, type PageObject } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { CreatePluginEditCommand } from '../contracts/plugin';
import type { PluginOperation } from '../contracts/pluginApi';
import type { ChangeSet } from '../contracts/changes';
import type { Macro } from '../contracts/macro';
import type { SymbolLibraryFile } from '../contracts/symbol';
import type { WireAttributes, WireObject } from '../contracts/wiring';
import { insertMacro } from '../macro/insert';
import { isElectricalPage } from '../rules/discipline';
import { applyChangeSet, composeChangeSets } from '../model/changes';
import { ok } from '../result';

type Operation<T extends PluginOperation['type']> = Extract<PluginOperation, { type: T }>;

const structureKey = (fn: EntityId | null, loc: EntityId | null): string =>
  `${fn ?? ''}|${loc ?? ''}`;
const designationKey = (d: Device): string =>
  `${structureKey(d.functionNodeId, d.locationNodeId)}|${d.productCode}`;

/** `$ref` → neue ID; sonst die ID selbst. */
function resolveRef(created: ReadonlyMap<string, EntityId>, value: string): EcadResult<EntityId> {
  if (!value.startsWith('$')) return ok(value);
  const id = created.get(value.slice(1));
  return id === undefined ? failResult('unknownObject', { id: value }) : ok(id);
}

/** Ein Entwurf mit den Nachschlagetabellen, die viele Schritte sonst je einzeln neu durchliefen. */
function createDraft(
  state: DocumentState,
  generateId: () => EntityId,
  created: Map<string, EntityId>,
) {
  const b = new ChangeBuilder(state);
  let deleted = false;
  let designations: Map<string, Set<EntityId>> | undefined;
  const pageNumbers = new Map<string, Set<number>>();
  const newPages: Page[] = [];
  const topZ = new Map<EntityId, number>();

  const designationsOf = (key: string): Set<EntityId> => {
    if (designations === undefined) {
      designations = new Map();
      for (const d of state.devices.values()) {
        if (d.productCode !== '') designationsOf(designationKey(d)).add(d.id);
      }
    }
    let set = designations.get(key);
    if (set === undefined) designations.set(key, (set = new Set()));
    return set;
  };

  const numbersOf = (fn: EntityId | null, loc: EntityId | null): Set<number> => {
    const key = structureKey(fn, loc);
    let set = pageNumbers.get(key);
    if (set === undefined) {
      set = new Set();
      for (const p of [...state.pages.values(), ...newPages]) {
        if (p.functionNodeId === fn && p.locationNodeId === loc) set.add(p.number);
      }
      pageNumbers.set(key, set);
    }
    return set;
  };

  const resolve = (value: string): EcadResult<EntityId> => resolveRef(created, value);

  /** Vorhandenes Objekt auf einem nicht gesperrten Layer. */
  const object = (value: string): EcadResult<PageObject> => {
    const id = resolve(value);
    if (!id.ok) return id;
    const o = b.object(id.value);
    if (o === undefined) return failResult('unknownObject', { id: id.value });
    if (isLayerLocked(state, o.layerId)) return failResult('layerLocked', { id: id.value });
    return ok(o);
  };

  const page = (value: string): EcadResult<Page> => {
    const id = resolve(value);
    if (!id.ok) return id;
    const p = b.page(id.value);
    return p === undefined ? failResult('unknownPage', { id: id.value }) : ok(p);
  };

  /** Weggelassenes Feld bleibt, `''` setzt leer: `productCode: ''` entfernt damit das Kennzeichen. */
  const updateDevice = (op: Operation<'updateDevice'>): EcadResult<void> => {
    const id = resolve(op.id);
    if (!id.ok) return id;
    const d = b.device(id.value);
    if (d === undefined) return failResult('unknownDevice', { id: id.value });
    const properties: Record<string, string> = { ...d.properties };
    for (const [key, value] of Object.entries(op.properties ?? {})) {
      if (value === '') Reflect.deleteProperty(properties, key);
      else properties[key] = value;
    }
    const after: Device = {
      ...d,
      productCode: op.productCode ?? d.productCode,
      description: op.description ?? d.description,
      properties,
    };
    if (after.productCode !== d.productCode) {
      if (after.productCode !== '') {
        const owners = designationsOf(designationKey(after));
        const [clash] = owners;
        if (clash !== undefined) return failResult('duplicateDesignation', { deviceId: clash });
        owners.add(d.id);
      }
      if (d.productCode !== '') designationsOf(designationKey(d)).delete(d.id);
    }
    b.putDevice(after);
    return ok(undefined);
  };

  const updateWire = (op: Operation<'updateWire'>): EcadResult<void> => {
    const o = object(op.id);
    if (!o.ok) return o;
    if (o.value.kind !== 'wire') return failResult('wrongObjectKind', { id: o.value.id });
    // Wie im Eigenschaftenfenster: Linien nicht elektrischer Seiten haben keinen Querschnitt und keine Aderfarbe.
    const electricalOnly = (op.crossSection ?? null) !== null || (op.color ?? null) !== null;
    if (electricalOnly && !isElectricalPage(b.state, o.value.pageId)) {
      return failResult('notOnThisPageKind', { id: o.value.id });
    }
    const attributes: WireAttributes = {
      ...o.value.attributes,
      ...(op.number === undefined
        ? {}
        : { number: op.number, numberSource: op.number === '' ? 'none' : 'manual' }),
      ...(op.crossSection === undefined
        ? {}
        : {
            crossSection: op.crossSection === null ? null : Math.round(op.crossSection * 1_000),
          }),
      ...(op.color === undefined ? {} : { color: op.color }),
    };
    b.putObject({ ...o.value, attributes } satisfies WireObject);
    return ok(undefined);
  };

  /**
   * Nächste freie Nummer NACH der Bezugsseite (nicht die erste Lücke davor). Ohne `kind` deren Art; Raster und
   * Schriftfeldwerte werden nicht übernommen.
   */
  const createPage = (op: Operation<'createPage'>): EcadResult<void> => {
    const after = page(op.afterPageId);
    if (!after.ok) return after;
    const { functionNodeId, locationNodeId, format, orientation, templateId } = after.value;
    const numbers = numbersOf(functionNodeId, locationNodeId);
    let number = after.value.number + 1;
    while (numbers.has(number)) number++;
    const added: Page = {
      id: generateId(),
      kind: (op.kind as Page['kind'] | undefined) ?? after.value.kind,
      functionNodeId,
      locationNodeId,
      number,
      title: op.title,
      format,
      orientation,
      templateId,
      gridSize: null,
      fieldValues: {},
    };
    numbers.add(number);
    newPages.push(added);
    b.putPage(added);
    if (op.ref !== undefined) created.set(op.ref, added.id);
    return ok(undefined);
  };

  /** Grafik-Layer, links an der Grundlinie; ohne `height` die Texthöhe des Projekts. */
  const createText = (op: Operation<'createText'>): EcadResult<void> => {
    const target = page(op.pageId);
    if (!target.ok) return target;
    const pageId = target.value.id;
    const layerId = BuiltinIds.layers.graphics;
    if (isLayerLocked(state, layerId)) return failResult('layerLocked', { id: layerId });
    const z = (topZ.get(pageId) ?? b.topZ(pageId, layerId)) + 1;
    topZ.set(pageId, z);
    b.putObject({
      id: generateId(),
      pageId,
      layerId,
      z,
      kind: 'text',
      position: op.position,
      content: op.content,
      height: op.height ?? state.settings.defaultTextHeight,
      rotation: 0,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
      color: null,
    });
    return ok(undefined);
  };

  const step = (op: Exclude<PluginOperation, { type: 'insertMacro' }>): EcadResult<void> => {
    switch (op.type) {
      case 'updateDevice':
        return updateDevice(op);
      case 'updateWire':
        return updateWire(op);
      case 'updateText': {
        const o = object(op.id);
        if (!o.ok) return o;
        if (o.value.kind !== 'text') return failResult('wrongObjectKind', { id: o.value.id });
        b.putObject({ ...o.value, content: op.content });
        return ok(undefined);
      }
      case 'updatePage': {
        const p = page(op.id);
        if (!p.ok) return p;
        b.putPage({ ...p.value, title: op.title });
        return ok(undefined);
      }
      case 'createPage':
        return createPage(op);
      case 'createText':
        return createText(op);
      case 'deleteObjects': {
        const ids = new Set<EntityId>();
        for (const value of op.ids) {
          const o = object(value);
          if (!o.ok) return o;
          ids.add(o.value.id);
        }
        for (const id of ids) b.removeObject(id);
        deleted ||= ids.size > 0;
        return ok(undefined);
      }
    }
  };

  return {
    step,
    build() {
      // Leitungsenden an gelöschten Objekten werden frei, verwaiste Knoten entfallen.
      if (deleted) reconcileWires(new WireDraft(b));
      return b.build();
    },
  };
}

/** Werte eines Wertesatzes, einzelne Werte gehen vor; fehlende Schlüssel nimmt `insertMacro` aus den Vorgaben. */
function macroCommand(
  op: Operation<'insertMacro'>,
  pageId: EntityId,
  macros: ReadonlyMap<string, Macro>,
  builtinLibraries: readonly SymbolLibraryFile[],
): EcadResult<Command> {
  const macro = macros.get(op.macroId);
  if (macro === undefined) return failResult('unknownReference', { id: op.macroId });
  let preset: Readonly<Record<string, string>> = {};
  if (op.valueSet !== undefined) {
    const set = macro.valueSets.find((v) => v.name === op.valueSet);
    if (set === undefined) return failResult('unknownReference', { id: op.valueSet });
    preset = set.values;
  }
  return ok(
    insertMacro(macro, {
      targetPageId: pageId,
      position: op.position,
      values: { ...preset, ...op.values },
      builtinLibraries,
    }),
  );
}

function prepareEdit(
  operations: readonly PluginOperation[],
  macros: ReadonlyMap<string, Macro>,
  builtinLibraries: readonly SymbolLibraryFile[],
  { state, generateId }: CommandContext,
): EcadResult<{ changes: ChangeSet; created: ReadonlyMap<string, EntityId> }> {
  const created = new Map<string, EntityId>();
  let current = state;
  let total: ChangeSet = { changes: [] };
  let draft: ReturnType<typeof createDraft> | null = null;

  /** Übernimmt ein ChangeSet in den Zwischenstand, den der nächste Abschnitt sieht. */
  const take = (changes: ChangeSet): EcadResult<void> => {
    const applied = applyChangeSet(current, changes);
    if (!applied.ok) return applied;
    current = applied.value;
    total = composeChangeSets(total, changes);
    return ok(undefined);
  };

  const run = (op: PluginOperation): EcadResult<void> => {
    if (op.type !== 'insertMacro') {
      draft ??= createDraft(current, generateId, created);
      return draft.step(op);
    }
    if (draft !== null) {
      const taken = take(draft.build());
      if (!taken.ok) return taken;
      draft = null;
    }
    const pageId = resolveRef(created, op.pageId);
    if (!pageId.ok) return pageId;
    const command = macroCommand(op, pageId.value, macros, builtinLibraries);
    if (!command.ok) return command;
    const prepared = command.value.prepare({ state: current, generateId });
    return prepared.ok ? take(prepared.value) : prepared;
  };

  for (const [index, op] of operations.entries()) {
    const result = run(op);
    if (!result.ok) {
      const params = { ...result.error.params, operation: index };
      return { ok: false, error: { ...result.error, params } };
    }
  }
  // Der letzte Abschnitt bleibt ungeprüft: `execute` prüft das Ganze beim Anwenden.
  const last = (draft as ReturnType<typeof createDraft> | null)?.build();
  return ok({
    changes: last === undefined ? total : composeChangeSets(total, last),
    created,
  });
}

export const createPluginEditCommand: CreatePluginEditCommand = ({
  label,
  operations,
  macros,
  builtinLibraries,
}) => {
  let created: Readonly<Record<string, string>> = {};
  const command: Command = {
    // Freier Text statt i18n-Schlüssel.
    labelKey: label,
    prepare(context) {
      created = {};
      const result = prepareEdit(operations, macros, builtinLibraries, context);
      if (!result.ok) return result;
      created = Object.fromEntries(result.value.created);
      return ok(result.value.changes);
    },
  };
  return { command, created: () => created };
};
