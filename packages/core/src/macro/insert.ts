import type { Command, DocumentState } from '../contracts/commands';
import type { PageDiscipline } from '../contracts/disciplines';
import type { FunctionKind, SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { ClipboardPayload } from '../contracts/editing';
import type { EcadResult } from '../contracts/errors';
import type {
  InsertMacroOptions,
  Macro,
  MacroInsertPlan,
  PlanMacroInsert,
} from '../contracts/macro';
import { PlcPlacementIssueLevels, type PlcChannel, type PlcModule } from '../contracts/plc';
import { ConnectorLimits } from '../contracts/wiring';
import { ChangeBuilder } from '../commands/builder';
import { findClipboardArticleConflicts, planPaste, type PasteReport } from '../commands/clipboard';
import { reconcileBuiltinSymbols } from '../commands/builtinSymbols';
import { failResult } from '../commands/helpers';
import { findObjectPageProblem, type PageProblem } from '../commands/pageProblem';
import { FunctionDefinitions } from '../rules/functionDefinitions';
import { channelAssignmentsValid, channelConnectionNames } from '../commands/plcSupport';
import { reject } from '../commands/stripSupport';
import { validateChangeSet } from '../model/changeValidation';
import { checkPlcPlacement } from '../plc/placement';
import { resolvePlcSlots } from '../plc/slots';
import { err, ok } from '../result';
import { createDeviceDesignationFormatter } from '../rules/deviceDesignation';
import { getPageDiscipline } from '../rules/discipline';
import { applyValues, resolveValues } from './placeholders';

/**
 * Makro einfügen (contracts/macro.ts `PlanMacroInsert`/`InsertMacro`, ADR 0065): Werte einsetzen, dann der
 * gewöhnliche Einfügeweg `planPaste` mit Zusätzen. Plan und Befehl sind derselbe Code auf einem Entwurf.
 */

/**
 * Passt das Makro auf eine Seite dieser Fachrichtung? `null` = ja, sonst der Ablehnungsgrund (dieselbe Prüfung
 * wie beim gewöhnlichen Einfügen).
 */
export function findMacroPageProblem(macro: Macro, target: PageDiscipline): PageProblem | null {
  const symbols = new Map(macro.content.projectSymbols.map((s) => [s.id, s.definition] as const));
  for (const o of macro.content.objects) {
    const representation =
      o.kind === 'symbol' ? symbols.get(o.symbolId)?.representation : undefined;
    const problem = findObjectPageProblem(o, representation, macro.discipline, target);
    if (problem !== null) return problem;
  }
  return null;
}

/** Kontakte, die an Betriebsmitteln jeder Art vorkommen (Hilfskontakte), und das neutrale Feld. */
const fitsAnyDevice = (kind: FunctionKind): boolean =>
  kind === 'blackBox' ||
  (FunctionDefinitions[kind].category === 'contact' &&
    kind !== 'powerContactNO' &&
    kind !== 'thermalContactNC' &&
    kind !== 'thermalContactNO');

/** Kennbuchstaben der Funktionen, die die Art eines Betriebsmittels festlegen. */
function deviceFamilies(kinds: readonly (FunctionKind | undefined)[]): Set<string> {
  const out = new Set<string>();
  for (const kind of kinds) {
    if (kind === undefined || fitsAnyDevice(kind)) continue;
    out.add(FunctionDefinitions[kind].letterCodes.singleLetter);
    // Die Ventilspule im Stromlaufplan gehört an das Ventil des Fluidplans.
    if (kind === 'solenoidValveCoil') out.add('Q');
  }
  return out;
}

/** Nächster freier Name `<Stamm>.<n>` innerhalb der Längengrenze. */
function freeContinuationName(name: string, taken: ReadonlySet<string>): string {
  const match = /^(.*)\.([0-9]{1,8})$/.exec(name);
  const stem = match?.[1] ?? name;
  for (let n = match === null ? 2 : Number(match[2]) + 1; ; n++) {
    const suffix = `.${String(n)}`;
    const candidate = `${stem.slice(0, ConnectorLimits.nameMaxLength - suffix.length).trimEnd()}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Unterbrechungsstellen: Im Makro paarweise vorhandene bekommen einen neuen Namen, wenn es ihn in der
 * Fachrichtung schon gibt; einzelne verbinden sich.
 */
function planContinuations(
  state: DocumentState,
  content: ClipboardPayload,
  discipline: PageDiscipline,
): { content: ClipboardPayload; continuations: MacroInsertPlan['continuations'] } {
  const own = new Map<string, number>();
  for (const o of content.objects) {
    if (o.kind !== 'continuation') continue;
    const name = o.name.trim();
    own.set(name, (own.get(name) ?? 0) + 1);
  }
  if (own.size === 0) return { content, continuations: [] };
  const used = new Set<string>();
  for (const o of state.pageObjects.values()) {
    if (o.kind === 'continuation' && getPageDiscipline(state, o.pageId) === discipline) {
      used.add(o.name.trim());
    }
  }
  const taken = new Set([...used, ...own.keys()]);
  const renamed = new Map<string, string>();
  const continuations = [...own.keys()].sort().map((name) => {
    if (!used.has(name)) return { name, insertedName: name, action: 'new' as const };
    if ((own.get(name) ?? 0) < 2) return { name, insertedName: name, action: 'joins' as const };
    const insertedName = freeContinuationName(name, taken);
    taken.add(insertedName);
    renamed.set(name, insertedName);
    return { name, insertedName, action: 'renamed' as const };
  });
  return {
    continuations,
    content: {
      ...content,
      objects: content.objects.map((o) => {
        const next = o.kind === 'continuation' ? renamed.get(o.name.trim()) : undefined;
        return o.kind === 'continuation' && next !== undefined ? { ...o, name: next } : o;
      }),
    },
  };
}

/** Betriebsmittel des Makros, deren Symbole Kanäle darstellen oder eine Baugruppe versorgen. */
function plcSourceDevices(content: ClipboardPayload): Set<EntityId> {
  const symbols = new Map(content.projectSymbols.map((s) => [s.id, s.definition] as const));
  const out = new Set<EntityId>();
  for (const o of content.objects) {
    if (o.kind !== 'symbol' || o.deviceId === null) continue;
    const definition = symbols.get(o.symbolId);
    if (
      definition !== undefined &&
      (definition.functionKind === 'plcPowerSupply' || resolvePlcSlots(definition).length > 0)
    ) {
      out.add(o.deviceId);
    }
  }
  return out;
}

/**
 * Darf das Betriebsmittel `source` des Makros an das vorhandene `target` gehängt werden? Eine Regel für Befehl und
 * Dialog. Leisten gehen nur an eine Leiste gleicher Art; Kabel werden immer neu angelegt, SPS-Baugruppen über
 * `plcTargets` gewählt. Sonst müssen die Funktionen zueinander passen: Legen beide Seiten eine Art fest
 * (Kennbuchstabe der Funktion, nicht des Kennzeichens), müssen sie sich überschneiden.
 */
function targetCheck(
  b: ChangeBuilder,
  content: ClipboardPayload,
  source: EntityId,
): (target: EntityId) => boolean {
  const kind = content.terminalStrips?.find((s) => s.deviceId === source)?.kind;
  const owned =
    content.cables?.some((c) => c.deviceId === source) === true ||
    plcSourceDevices(content).has(source);
  const symbols = new Map(content.projectSymbols.map((s) => [s.id, s.definition] as const));
  const own =
    kind === undefined
      ? deviceFamilies(
          content.objects.map((o) =>
            o.kind === 'symbol' && o.deviceId === source
              ? symbols.get(o.symbolId)?.functionKind
              : undefined,
          ),
        )
      : new Set<string>();
  return (target) => {
    if (
      owned ||
      b.cableOfDevice(target) !== undefined ||
      b.moduleOfDevice(target) !== undefined ||
      b.stripOfDevice(target)?.kind !== kind
    ) {
      return false;
    }
    const there = deviceFamilies(
      b.instancesOfDevice(target).map((i) => b.symbol(i.symbolId)?.definition.functionKind),
    );
    return own.size === 0 || there.size === 0 || [...own].some((letter) => there.has(letter));
  };
}

/** Vorhandene Betriebsmittel, an die sich `sourceDeviceId` des Makros hängen lässt (für den Dialog). */
export function findMacroTargets(
  state: DocumentState,
  macro: Macro,
  sourceDeviceId: EntityId,
): readonly EntityId[] {
  const fits = targetCheck(new ChangeBuilder(state), macro.content, sourceDeviceId);
  return [...state.devices.keys()].filter(fits);
}

/** Ziele prüfen und zu „Betriebsmittel des Makros → vorhandenes“ zusammenführen. */
function resolveTargets(
  b: ChangeBuilder,
  content: ClipboardPayload,
  options: InsertMacroOptions,
): EcadResult<Map<EntityId, EntityId>> {
  const devices = new Set(content.devices.map((d) => d.id));
  const plc = plcSourceDevices(content);
  const out = new Map<EntityId, EntityId>();
  const taken = new Set<EntityId>();
  for (const [source, target] of Object.entries(options.deviceTargets ?? {})) {
    if (!devices.has(source) || b.device(target) === undefined) {
      return failResult('unknownDevice', { id: target });
    }
    if (taken.has(target)) return failResult('macroDuplicateTarget', { id: target });
    taken.add(target);
    if (!targetCheck(b, content, source)(target)) {
      return failResult('macroTargetNotAllowed', { id: target });
    }
    out.set(source, target);
  }
  for (const [source, moduleId] of Object.entries(options.plcTargets ?? {})) {
    if (!plc.has(source)) return failResult('macroTargetNotAllowed', { id: source });
    const module = b.get('plcModule', moduleId);
    if (module === undefined) return reject('commandErrors.plc.unknownModule', { id: moduleId });
    out.set(source, module.deviceId);
  }
  return ok(out);
}

/** Kanalsymbole auf die nächsten freien Kanäle passender Art der gewählten Baugruppen setzen. */
function assignChannels(
  b: ChangeBuilder,
  content: ClipboardPayload,
  plcTargets: Readonly<Record<EntityId, EntityId>>,
  report: PasteReport,
): EcadResult<void> {
  const state = b.state;
  const taken = new Set<EntityId>();
  const moduleOf = (source: EntityId): PlcModule | undefined => {
    const id = Object.hasOwn(plcTargets, source) ? plcTargets[source] : undefined;
    return id === undefined ? undefined : b.get('plcModule', id);
  };
  const symbols = content.objects
    .filter((o): o is SymbolInstanceObject => o.kind === 'symbol' && o.deviceId !== null)
    .sort((p, q) => p.position.y - q.position.y || p.position.x - q.position.x);
  for (const source of symbols) {
    const module = moduleOf(source.deviceId ?? '');
    if (module === undefined) continue;
    const inst = b.instance(report.objectMap.get(source.id) ?? '');
    const definition = inst === undefined ? undefined : b.symbol(inst.symbolId)?.definition;
    if (inst === undefined || definition === undefined) continue;
    if (definition.functionKind === 'plcPowerSupply') {
      const hasMain = b
        .instancesOfDevice(module.deviceId)
        .some((i) => i.role === 'main' && i.id !== inst.id);
      b.putObject({ ...inst, role: hasMain ? 'secondary' : 'main' });
      continue;
    }
    const slots = resolvePlcSlots(definition);
    if (slots.length === 0) continue;
    const all = state
      .getPlcChannelIds(module.id)
      .map((id) => state.plcChannels.get(id))
      .filter((c): c is PlcChannel => c !== undefined);
    const channels: PlcChannel[] = [];
    for (const slot of slots) {
      const next = all.find(
        (c) =>
          c.signalType === slot.signalType &&
          c.terminals.length === slot.connectionIds.length &&
          !taken.has(c.id) &&
          state.getPlcChannelUsage(c.id).length === 0,
      );
      if (next === undefined) {
        return reject('commandErrors.plc.notEnoughFreeChannels', { id: module.id });
      }
      taken.add(next.id);
      channels.push(next);
    }
    const check = checkPlcPlacement(state, {
      definition,
      moduleId: module.id,
      channels: channels.map((c) => c.id),
    });
    const blocking = check.issues.find((i) => PlcPlacementIssueLevels[i.code] === 'block');
    if (blocking !== undefined) return reject(`commandErrors.plc.${blocking.code}`);
    const assignments: Record<string, { channelId: EntityId; terminal: number }> = {};
    slots.forEach((slot, i) => {
      const channelId = channels[i]?.id ?? '';
      slot.connectionIds.forEach((connectionId, terminal) => {
        assignments[connectionId] = { channelId, terminal };
      });
    });
    const assigned: SymbolInstanceObject = {
      ...inst,
      role: 'secondary',
      channelAssignments: assignments,
      connectionNames: channelConnectionNames(b, inst, assignments),
    };
    if (!channelAssignmentsValid(b, assigned)) {
      return reject('commandErrors.plc.signalTypeMismatch');
    }
    b.putObject(assigned);
  }
  return ok(undefined);
}

function describeDevices(
  b: ChangeBuilder,
  content: ClipboardPayload,
  options: InsertMacroOptions,
  report: PasteReport,
): MacroInsertPlan['devices'] {
  const { structureNodes, settings } = b.state;
  const format = createDeviceDesignationFormatter(structureNodes, settings.designationStyle);
  const sources = new Map(content.devices.map((d) => [d.id, d] as const));
  const strips = new Map((content.terminalStrips ?? []).map((s) => [s.deviceId, s.kind] as const));
  const cables = new Set((content.cables ?? []).map((c) => c.deviceId));
  const plc = plcSourceDevices(content);
  const targeted = new Set([
    ...Object.keys(options.deviceTargets ?? {}),
    ...Object.keys(options.plcTargets ?? {}),
  ]);
  const out: MacroInsertPlan['devices'][number][] = [];
  for (const [sourceDeviceId, id] of report.deviceMap) {
    const source = sources.get(sourceDeviceId);
    const device = b.device(id);
    if (source === undefined || device === undefined) continue;
    const strip = strips.get(sourceDeviceId);
    out.push({
      sourceDeviceId,
      sourceCode: source.productCode,
      designation: format(device),
      kind:
        strip !== undefined
          ? strip === 'connector'
            ? 'connector'
            : 'terminalStrip'
          : cables.has(sourceDeviceId)
            ? 'cable'
            : plc.has(sourceDeviceId)
              ? 'plcModule'
              : 'device',
      action: targeted.has(sourceDeviceId)
        ? 'target'
        : report.reused.has(id)
          ? 'sameDesignation'
          : 'new',
    });
  }
  return out;
}

/** Schreibt das Makro in den Entwurf und beschreibt, was dabei entsteht. */
function draftMacro(
  b: ChangeBuilder,
  macro: Macro,
  options: InsertMacroOptions,
  generateId: () => EntityId,
): EcadResult<MacroInsertPlan> {
  const state = b.state;
  if (!state.pages.has(options.targetPageId)) {
    return failResult('unknownPage', { id: options.targetPageId });
  }
  const discipline = getPageDiscipline(state, options.targetPageId);
  const problem = findMacroPageProblem(macro, discipline);
  if (problem !== null) return failResult(problem);
  const values = resolveValues(macro, options.values);
  if (!values.ok) return err(values.error);
  const reconciled = reconcileBuiltinSymbols(
    state,
    applyValues(macro, values.values),
    options.builtinLibraries,
  );
  const { content, continuations } = planContinuations(state, reconciled.content, discipline);
  const targets = resolveTargets(b, content, options);
  if (!targets.ok) return targets;

  const report = planPaste(
    b,
    {
      payload: content,
      targetPageOf: () => options.targetPageId,
      delta: {
        x: Math.round(options.position.x) - content.anchor.x,
        y: Math.round(options.position.y) - content.anchor.y,
      },
      mode: 'renumber',
      sameProject: false,
      macro: { deviceTargets: targets.value },
    },
    generateId,
  );
  if (!report.ok) return report;
  const assigned = assignChannels(b, content, options.plcTargets ?? {}, report.value);
  if (!assigned.ok) return assigned;
  const valid = validateChangeSet(b.build(), state);
  if (!valid.ok) return valid;

  const used = new Set(
    content.objects.flatMap((o) => (o.kind === 'potentialConnector' ? [o.potentialId] : [])),
  );
  const potentials = new Map(
    (content.potentials ?? []).filter((p) => used.has(p.id)).map((p) => [p.name, p.type] as const),
  );
  const assignedArticles = new Set((content.articleAssignments ?? []).map((a) => a.articleId));
  return ok({
    devices: describeDevices(b, content, options, report.value),
    continuations,
    potentials: [...potentials.keys()].sort().map((name) => {
      const existing = state.findPotentialByName(name);
      const inserted = potentials.get(name);
      if (existing === undefined) return { name, action: 'new' as const };
      return inserted === undefined || inserted === existing.type
        ? { name, action: 'existing' as const }
        : {
            name,
            action: 'existing' as const,
            typeConflict: { inserted, existing: existing.type },
          };
    }),
    ownSymbols: reconciled.ownSymbols,
    articleConflicts: findClipboardArticleConflicts(state, {
      ...content,
      articles: (content.articles ?? []).filter((a) => assignedArticles.has(a.id)),
    }).map((a) => a.id),
  });
}

/** IDs für den Plan: Sie verlassen diese Funktion nicht. */
function planIds(): () => EntityId {
  let n = 0;
  return () => {
    n += 1;
    return `ffffffff-ffff-4fff-bfff-${n.toString(16).padStart(12, '0')}`;
  };
}

export const planMacroInsert: PlanMacroInsert = (state, macro, options) =>
  draftMacro(new ChangeBuilder(state), macro, options, planIds());

export function insertMacro(macro: Macro, options: InsertMacroOptions): Command {
  return {
    labelKey: 'commands.insertMacro',
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const drafted = draftMacro(b, macro, options, generateId);
      if (!drafted.ok) return drafted;
      return ok(b.build());
    },
  };
}
