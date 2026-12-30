import { PageDisciplineKinds } from '../contracts/disciplines';
import { checkEmbeddedImages } from '../images/files';
import { collectImageRefs } from '../images/refs';
import type { ClipboardPayload } from '../contracts/editing';
import { ClipboardFormat } from '../contracts/editing';
import {
  MacroFormat,
  MacroLimits,
  MacroPlaceholderKinds,
  type Macro,
  type MacroFile,
  type ValidateMacroFile,
} from '../contracts/macro';
import { checkArticle, checkArticleAssignment } from '../model/articleValidate';
import { runTolerantCheck } from '../model/loadTolerance';
import {
  ValidationFailure,
  asRec,
  checkKeys,
  id,
  int,
  oneOf,
  str,
  type Rec,
} from '../model/primitives';
import { createDocumentState } from '../model/state';
import { checkProjectSymbol } from '../model/symbolValidate';
import {
  checkCable,
  checkCableCore,
  checkCableType,
  checkStripEntry,
  checkTerminalBridge,
  checkTerminalStrip,
  checkTerminalType,
} from '../model/terminalCableValidate';
import { checkDevice, checkPageObject } from '../model/validate';
import { checkPotential } from '../model/wiringValidate';
import { err, ok } from '../result';
import { macroSnapshot } from './document';
import {
  applyValues,
  findMarkers,
  isPlaceholderKey,
  isValidValue,
  macroError,
  type MacroErrorReason,
} from './placeholders';

/**
 * Prüfung einer Makrodatei (contracts/macro.ts `ValidateMacroFile`). Fremde Dateien sind nicht
 * vertrauenswürdig: zuerst Größe, Tiefe und gefährliche Schlüssel, dann Form und Grenzen, dann Marken und
 * Bindungen, zuletzt der Inhalt mit Vorgabewerten als Projekt mit einer Seite.
 */

/** Tiefer ist kein gültiges Makro verschachtelt. */
const MaxDepth = 32;
/** Grenze je Liste neben `maxObjects`. */
const MaxEntities = 20_000;

class MacroFailure extends Error {
  constructor(
    readonly reason: MacroErrorReason,
    readonly params: Readonly<Record<string, string>> = {},
  ) {
    super(reason);
  }
}

const invalid = (field: string, detail = 'invalid'): never => {
  throw new MacroFailure('macroInvalid', { field, detail });
};
const tooLarge = (field: string): never => {
  throw new MacroFailure('macroTooLarge', { field });
};

/** Vor allem anderen (auch vor dem Kopieren beim Entfernen unbekannter Felder): Tiefe, Umfang, Schlüssel. */
function checkRaw(raw: unknown): void {
  let size = 0;
  const walk = (v: unknown, depth: number): void => {
    if (depth > MaxDepth) invalid('file', 'tooDeep');
    size += typeof v === 'string' ? v.length + 2 : 1;
    if (size > MacroLimits.fileMaxBytes) tooLarge('file');
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
    } else if (typeof v === 'object' && v !== null) {
      for (const [k, x] of Object.entries(v)) {
        if (k === '__proto__') invalid('file', 'forbiddenKey');
        size += k.length;
        walk(x, depth + 1);
      }
    }
  };
  walk(raw, 0);
}

function list(v: unknown, field: string, max: number): readonly unknown[] {
  if (!Array.isArray(v)) return invalid(field, 'notArray');
  if (v.length > max) return tooLarge(field);
  return v;
}

const EntityLists = {
  devices: checkDevice,
  projectSymbols: checkProjectSymbol,
  potentials: checkPotential,
  terminalStrips: checkTerminalStrip,
  stripEntries: checkStripEntry,
  terminalBridges: checkTerminalBridge,
  terminalTypes: checkTerminalType,
  cables: checkCable,
  cableCores: checkCableCore,
  cableTypes: checkCableType,
  articles: checkArticle,
  articleAssignments: checkArticleAssignment,
} satisfies Partial<Record<keyof ClipboardPayload, (value: unknown, field?: string) => void>>;
const RequiredLists: ReadonlySet<string> = new Set(['devices', 'projectSymbols']);

function checkContent(value: unknown, withImages: boolean): void {
  const r = asRec(value, 'macro.content');
  const optional = Object.keys(EntityLists).filter(
    (k) => !RequiredLists.has(k) && r[k] !== undefined,
  );
  checkKeys(
    r,
    [
      'format',
      'formatVersion',
      'sourceProjectId',
      'anchor',
      'objects',
      'devices',
      'projectSymbols',
      ...optional,
      ...(withImages && r['images'] !== undefined ? ['images'] : []),
    ],
    'macro.content',
  );
  if (r['format'] !== ClipboardFormat.id) invalid('macro.content.format');
  if (r['formatVersion'] !== ClipboardFormat.version) invalid('macro.content.formatVersion');
  if (r['sourceProjectId'] !== '') invalid('macro.content.sourceProjectId');
  const anchor = asRec(r['anchor'], 'macro.content.anchor');
  checkKeys(anchor, ['x', 'y'], 'macro.content.anchor');
  int(anchor['x'], 'macro.content.anchor.x', -10_000_000, 10_000_000);
  int(anchor['y'], 'macro.content.anchor.y', -10_000_000, 10_000_000);

  const objects = list(r['objects'], 'macro.content.objects', MacroLimits.maxObjects);
  if (objects.length === 0) invalid('macro.content.objects', 'empty');
  let pageId: unknown;
  objects.forEach((o, i) => {
    const field = `macro.content.objects[${String(i)}]`;
    checkPageObject(o, field);
    const rec = o as Rec;
    if (rec['kind'] === 'cabinetView') invalid(`${field}.kind`);
    pageId ??= rec['pageId'];
    if (rec['pageId'] !== pageId) invalid(`${field}.pageId`, 'foreignPage');
  });
  // Nur Version 3 trägt Bilder; jeder Verweis braucht seine Daten in der Datei (ADR 0095).
  const images = r['images'];
  checkEmbeddedImages(
    images,
    collectImageRefs({
      pageObjects: objects as { kind: string }[],
      titleBlockTemplates: [],
    }),
    'macro.content.images',
  );
  for (const [key, check] of Object.entries(EntityLists)) {
    if (r[key] === undefined) continue;
    list(r[key], `macro.content.${key}`, MaxEntities).forEach((x, i) => {
      check(x, `macro.content.${key}[${String(i)}]`);
    });
  }
}

function checkPlaceholders(macro: Rec): void {
  const content = macro['content'] as ClipboardPayload;
  const wires = new Set(content.objects.filter((o) => o.kind === 'wire').map((o) => o.id));
  const assignments = new Set((content.articleAssignments ?? []).map((a) => a.id));
  const articles = new Set((content.articles ?? []).map((a) => a.id));
  const placeholders = list(
    macro['placeholders'],
    'macro.placeholders',
    MacroLimits.maxPlaceholders,
  );
  const byKey = new Map<string, Macro['placeholders'][number]>();
  const bound = new Set<string>();
  placeholders.forEach((value, i) => {
    const field = `macro.placeholders[${String(i)}]`;
    const p = asRec(value, field);
    checkKeys(p, ['key', 'kind', 'label', 'defaultValue', 'bindings'], field);
    const key = str(p['key'], `${field}.key`, 32, 1);
    if (!isPlaceholderKey(key) || byKey.has(key)) invalid(`${field}.key`);
    const kind = oneOf(p['kind'], MacroPlaceholderKinds, `${field}.kind`);
    str(p['label'], `${field}.label`, MacroLimits.labelMaxLength);
    if (!isValidValue({ kind }, p['defaultValue'], articles)) invalid(`${field}.defaultValue`);
    const bindings = list(
      p['bindings'],
      `${field}.bindings`,
      MacroLimits.maxBindingsPerPlaceholder,
    );
    if (kind === 'text' && bindings.length > 0) invalid(`${field}.bindings`);
    bindings.forEach((raw, k) => {
      const at = `${field}.bindings[${String(k)}]`;
      const b = asRec(raw, at);
      if (kind === 'article') {
        checkKeys(b, ['field', 'assignmentId'], at);
        if (b['field'] !== 'articleAssignment.article') invalid(`${at}.field`);
        const target = id(b['assignmentId'], `${at}.assignmentId`);
        if (!assignments.has(target)) invalid(`${at}.assignmentId`, 'unknownReference');
      } else {
        checkKeys(b, ['field', 'objectId'], at);
        if (b['field'] !== `wire.${kind}`) invalid(`${at}.field`);
        const target = id(b['objectId'], `${at}.objectId`);
        if (!wires.has(target)) invalid(`${at}.objectId`, 'unknownReference');
      }
      const unique = `${String(b['field'])} ${String(b['objectId'] ?? b['assignmentId'])}`;
      if (bound.has(unique)) invalid(at, 'duplicateBinding');
      bound.add(unique);
    });
    byKey.set(key, p as unknown as Macro['placeholders'][number]);
  });

  const names = new Set<string>();
  list(macro['valueSets'], 'macro.valueSets', MacroLimits.maxValueSets).forEach((value, i) => {
    const field = `macro.valueSets[${String(i)}]`;
    const set = asRec(value, field);
    checkKeys(set, ['name', 'values'], field);
    const name = str(set['name'], `${field}.name`, MacroLimits.nameMaxLength, 1);
    if (names.has(name)) invalid(`${field}.name`, 'duplicateName');
    names.add(name);
    for (const [key, v] of Object.entries(asRec(set['values'], `${field}.values`))) {
      const p = byKey.get(key);
      if (p === undefined) {
        throw new MacroFailure('macroUnknownPlaceholder', { key, field: `${field}.values` });
      }
      if (!isValidValue(p, v, articles)) invalid(`${field}.values.${key}`);
    }
  });

  for (const key of findMarkers(content)) {
    if (byKey.get(key)?.kind !== 'text') {
      throw new MacroFailure('macroUnknownPlaceholder', { key });
    }
  }
}

/**
 * Umsetzschritt 1 → 2 (M14, ADR 0090), vor der Prüfung: Version 1 kennt `functions` nur nicht, ihr Inhalt gilt
 * unverändert. Die Eingabe bleibt, wie sie ist. Alles andere geht unverändert an `checkFile`. Version 2 und 3
 * unterscheiden sich nur darin, ob Bilder dabei sind (M15).
 */
function upgradeFile(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  return (raw as Rec)['formatVersion'] === MacroFormat.oldestVersion
    ? { ...raw, formatVersion: MacroFormat.versionWithoutImages }
    : raw;
}

function checkFile(raw: unknown): void {
  const file = asRec(raw, 'file');
  if (file['format'] !== MacroFormat.id) invalid('format');
  const version = file['formatVersion'];
  if (typeof version === 'number' && version > MacroFormat.version) {
    throw new MacroFailure('macroTooNew');
  }
  if (version !== MacroFormat.version && version !== MacroFormat.versionWithoutImages) {
    invalid('formatVersion');
  }
  checkKeys(file, ['format', 'formatVersion', 'macro'], 'file');
  const macro = asRec(file['macro'], 'macro');
  checkKeys(
    macro,
    [
      'id',
      'name',
      'description',
      'category',
      'keywords',
      'discipline',
      'placeholders',
      'valueSets',
      'content',
    ],
    'macro',
  );
  id(macro['id'], 'macro.id');
  str(macro['name'], 'macro.name', MacroLimits.nameMaxLength, 1);
  str(macro['description'], 'macro.description', MacroLimits.descriptionMaxLength);
  const category = str(macro['category'], 'macro.category', MacroLimits.categoryMaxLength);
  if (category !== '' && category.split('/').some((level) => level.trim() === '')) {
    invalid('macro.category');
  }
  list(macro['keywords'], 'macro.keywords', MacroLimits.maxKeywords).forEach((k, i) => {
    str(k, `macro.keywords[${String(i)}]`, MacroLimits.keywordMaxLength, 1);
  });
  const discipline = oneOf(macro['discipline'], PageDisciplineKinds, 'macro.discipline');
  checkContent(macro['content'], version === MacroFormat.version);
  checkPlaceholders(macro);

  const m = macro as unknown as Macro;
  const defaults = new Map(m.placeholders.map((p) => [p.key, p.defaultValue] as const));
  const content = applyValues(m, defaults);
  const pageId = content.objects[0]?.pageId ?? '';
  const loaded = createDocumentState(macroSnapshot(content, discipline, pageId));
  if (!loaded.ok) {
    invalid(
      String(loaded.error.params?.['field'] ?? 'macro.content'),
      String(loaded.error.params?.['reason'] ?? 'content'),
    );
  }
}

export const validateMacroFile: ValidateMacroFile = (raw, options) => {
  try {
    checkRaw(raw);
    const result = runTolerantCheck(upgradeFile(raw), options.unknownFields, checkFile);
    return ok({ file: result.value as MacroFile, strippedFields: result.strippedFields });
  } catch (e) {
    if (e instanceof MacroFailure) return err(macroError(e.reason, e.params));
    if (e instanceof ValidationFailure) {
      return err(macroError('macroInvalid', { field: e.field, detail: e.reason }));
    }
    // Ein Formfehler, den die Einzelprüfungen nicht vorhersehen, darf den Aufrufer nicht abbrechen.
    if (e instanceof Error) {
      return err(macroError('macroInvalid', { field: 'file', detail: 'unreadable' }));
    }
    throw e;
  }
};
