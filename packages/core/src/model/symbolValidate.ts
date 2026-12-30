import { runTolerantCheck, type ExchangeFileOptions, type TolerantResult } from './loadTolerance';
import { ContactKinds, FunctionKinds } from '../contracts/device';
import { LineTypes, TextHAligns, TextVAligns } from '../contracts/document';
import type { EcadError, EcadResult } from '../contracts/errors';
import { Units } from '../contracts/geometry';
import {
  ConnectionDirections,
  ProjectSymbolLibraryId,
  RepresentationKinds,
  SymbolLibraryFormat,
  SymbolLimits,
  SymbolTextSlotKeyPattern,
  type SymbolDefinition,
  type SymbolLibraryFile,
} from '../contracts/symbol';
import { ecadError, err, ok } from '../result';
import {
  IdPattern,
  ValidationFailure,
  asRec,
  bool,
  checkKeys,
  fail,
  int,
  oneOf,
  str,
  type Rec,
} from './primitives';

/**
 * Validatoren für Symboldefinitionen, Projektsymbole und Bibliotheksdateien (ADR 0014).
 * Prüfen nur Form, Wertebereiche, Raster und Eindeutigkeit innerhalb der Datei; Verweise im Dokument
 * (Symbolinstanzen → Projektsymbol) prüft `validateChangeSet`.
 *
 * Fehlercodes: `validateSymbolDefinition`/`validateSymbolLibraryFile` → `INVALID_SYMBOL_LIBRARY`,
 * der Entitätsvalidator `checkProjectSymbol` wirft wie alle Entitätsprüfer `ValidationFailure`
 * (→ `INVALID_DOCUMENT_CHANGE`). In beiden Fällen: `params.reason` (maschinenlesbar), `params.field`.
 */

const KeyPattern = new RegExp(SymbolLimits.keyPattern);
const LibraryIdPattern = new RegExp(SymbolLimits.libraryIdPattern);
const CategoryIdPattern = new RegExp(SymbolLimits.categoryIdPattern);
const VersionPattern = new RegExp(SymbolLimits.versionPattern);
const ConnectionIdPattern = new RegExp(SymbolLimits.connectionIdPattern);
const SlotKeyPattern = new RegExp(SymbolTextSlotKeyPattern);

const FunctionKindList: readonly string[] = FunctionKinds;
const MaxSourceLength = 100;
const MaxRevision = 1_000_000_000;

// --- Primitive für lokale Symbolkoordinaten ------------------------------------------------------

function local(v: unknown, field: string): number {
  return int(v, field, -SymbolLimits.maxExtent, SymbolLimits.maxExtent);
}

function localPoint(v: unknown, field: string): { readonly x: number; readonly y: number } {
  const r = asRec(v, field);
  checkKeys(r, ['x', 'y'], field);
  return { x: local(r['x'], `${field}.x`), y: local(r['y'], `${field}.y`) };
}

function positiveLocal(v: unknown, field: string): number {
  return int(v, field, 1, 2 * SymbolLimits.maxExtent);
}

function localAngle(v: unknown, field: string): number {
  return int(v, field, 0, Units.fullCircle - 1);
}

function localizedText(v: unknown, field: string, max: number, required: boolean): void {
  const r = asRec(v, field);
  checkKeys(r, ['de', 'en'], field);
  str(r['de'], `${field}.de`, max, required ? 1 : 0);
  str(r['en'], `${field}.en`, max, required ? 1 : 0);
}

function symbolStroke(v: unknown, field: string): void {
  const r = asRec(v, field);
  checkKeys(r, ['width', 'lineType'], field);
  if (r['width'] !== null) {
    int(r['width'], `${field}.width`, SymbolLimits.minLineWidth, SymbolLimits.maxLineWidth);
  }
  if (r['lineType'] !== null) oneOf(r['lineType'], LineTypes, `${field}.lineType`);
}

function checkGraphic(v: unknown, field: string): void {
  const r = asRec(v, field);
  switch (r['kind']) {
    case 'line':
      checkKeys(r, ['kind', 'start', 'end', 'stroke'], field);
      localPoint(r['start'], `${field}.start`);
      localPoint(r['end'], `${field}.end`);
      symbolStroke(r['stroke'], `${field}.stroke`);
      break;
    case 'polyline': {
      checkKeys(r, ['kind', 'points', 'closed', 'filled', 'stroke'], field);
      const pts = r['points'];
      if (!Array.isArray(pts)) fail('notArray', `${field}.points`);
      if (pts.length < 2) fail('tooFewPoints', `${field}.points`);
      if (pts.length > SymbolLimits.maxPolylinePoints) fail('tooMany', `${field}.points`);
      pts.forEach((p, i) => {
        localPoint(p, `${field}.points[${String(i)}]`);
      });
      const closed = bool(r['closed'], `${field}.closed`);
      const filled = bool(r['filled'], `${field}.filled`);
      if (filled && !closed) fail('fillRequiresClosed', `${field}.filled`);
      symbolStroke(r['stroke'], `${field}.stroke`);
      break;
    }
    case 'rectangle': {
      checkKeys(r, ['kind', 'origin', 'width', 'height', 'filled', 'stroke'], field);
      const o = localPoint(r['origin'], `${field}.origin`);
      const w = positiveLocal(r['width'], `${field}.width`);
      const h = positiveLocal(r['height'], `${field}.height`);
      if (o.x + w > SymbolLimits.maxExtent || o.y + h > SymbolLimits.maxExtent) {
        fail('outOfRange', `${field}.width`);
      }
      bool(r['filled'], `${field}.filled`);
      symbolStroke(r['stroke'], `${field}.stroke`);
      break;
    }
    case 'circle':
    case 'arc': {
      const isArc = r['kind'] === 'arc';
      checkKeys(
        r,
        isArc
          ? ['kind', 'center', 'radius', 'startAngle', 'sweepAngle', 'stroke']
          : ['kind', 'center', 'radius', 'filled', 'stroke'],
        field,
      );
      const c = localPoint(r['center'], `${field}.center`);
      const rad = positiveLocal(r['radius'], `${field}.radius`);
      if (
        Math.abs(c.x) + rad > SymbolLimits.maxExtent ||
        Math.abs(c.y) + rad > SymbolLimits.maxExtent
      ) {
        fail('outOfRange', `${field}.radius`);
      }
      if (isArc) {
        localAngle(r['startAngle'], `${field}.startAngle`);
        const sweep = int(
          r['sweepAngle'],
          `${field}.sweepAngle`,
          -(Units.fullCircle - 1),
          Units.fullCircle - 1,
        );
        if (sweep === 0) fail('zeroSweep', `${field}.sweepAngle`);
      } else {
        bool(r['filled'], `${field}.filled`);
      }
      symbolStroke(r['stroke'], `${field}.stroke`);
      break;
    }
    case 'text':
      checkKeys(
        r,
        ['kind', 'position', 'content', 'height', 'rotation', 'hAlign', 'vAlign', 'keepUpright'],
        field,
      );
      localPoint(r['position'], `${field}.position`);
      str(r['content'], `${field}.content`, SymbolLimits.textMaxLength, 1);
      textHeight(r['height'], `${field}.height`);
      localAngle(r['rotation'], `${field}.rotation`);
      oneOf(r['hAlign'], TextHAligns, `${field}.hAlign`);
      oneOf(r['vAlign'], TextVAligns, `${field}.vAlign`);
      bool(r['keepUpright'], `${field}.keepUpright`);
      break;
    default:
      fail('invalidEnum', `${field}.kind`);
  }
}

function textHeight(v: unknown, field: string): void {
  int(v, field, SymbolLimits.minTextHeight, SymbolLimits.maxTextHeight);
}

function onGrid(value: number, grid: number): boolean {
  return ((value % grid) + grid) % grid === 0;
}

function checkConnection(v: unknown, field: string, grid: number): string {
  const r = asRec(v, field);
  checkKeys(r, ['id', 'defaultName', 'position', 'direction', 'nameLabel'], field);
  const cid = str(r['id'], `${field}.id`, 16, 1);
  if (!ConnectionIdPattern.test(cid)) fail('invalidKey', `${field}.id`);
  str(r['defaultName'], `${field}.defaultName`, SymbolLimits.connectionNameMaxLength);
  const p = localPoint(r['position'], `${field}.position`);
  if (!onGrid(p.x, grid) || !onGrid(p.y, grid)) fail('offGrid', `${field}.position`);
  oneOf(r['direction'], ConnectionDirections, `${field}.direction`);
  if (r['nameLabel'] !== null) {
    const l = asRec(r['nameLabel'], `${field}.nameLabel`);
    checkKeys(l, ['offset', 'hAlign', 'vAlign'], `${field}.nameLabel`);
    localPoint(l['offset'], `${field}.nameLabel.offset`);
    oneOf(l['hAlign'], TextHAligns, `${field}.nameLabel.hAlign`);
    oneOf(l['vAlign'], TextVAligns, `${field}.nameLabel.vAlign`);
  }
  return cid;
}

function checkTextSlot(v: unknown, field: string): string {
  const r = asRec(v, field);
  checkKeys(
    r,
    ['key', 'source', 'position', 'height', 'rotation', 'hAlign', 'vAlign', 'keepUpright'],
    field,
  );
  const key = str(r['key'], `${field}.key`, 32, 1);
  if (!SlotKeyPattern.test(key)) fail('invalidKey', `${field}.key`);
  // Unbekannte Quellen sind erlaubt (Symbol bleibt ladbar, Text bleibt leer).
  str(r['source'], `${field}.source`, MaxSourceLength, 1);
  localPoint(r['position'], `${field}.position`);
  textHeight(r['height'], `${field}.height`);
  localAngle(r['rotation'], `${field}.rotation`);
  oneOf(r['hAlign'], TextHAligns, `${field}.hAlign`);
  oneOf(r['vAlign'], TextVAligns, `${field}.vAlign`);
  bool(r['keepUpright'], `${field}.keepUpright`);
  return key;
}

function checkList(v: unknown, field: string, max: number): readonly unknown[] {
  if (!Array.isArray(v)) fail('notArray', field);
  if (v.length > max) fail('tooMany', field);
  return v as readonly unknown[];
}

function checkSymbolCommon(r: Rec, field: string, grid: number): void {
  // `contactKind`, `bridgedConnections`, `potentialPaths`, `pathContactKinds` sind optional (rückwärtskompatibel);
  // `undefined` zählt wie "fehlt".
  const hasContactKind = r['contactKind'] !== undefined;
  const hasBridged = r['bridgedConnections'] !== undefined;
  const hasPaths = r['potentialPaths'] !== undefined;
  const hasPathKinds = r['pathContactKinds'] !== undefined;
  checkKeys(
    r,
    [
      'key',
      'revision',
      'name',
      'description',
      'categoryId',
      'functionKind',
      ...(hasContactKind ? ['contactKind'] : []),
      'representation',
      'graphics',
      'connections',
      'textSlots',
      'keywords',
      ...(hasBridged ? ['bridgedConnections'] : []),
      ...(hasPaths ? ['potentialPaths'] : []),
      ...(hasPathKinds ? ['pathContactKinds'] : []),
    ],
    field,
  );
  if (hasContactKind) oneOf(r['contactKind'], ContactKinds, `${field}.contactKind`);
  const key = str(r['key'], `${field}.key`, SymbolLimits.keyMaxLength, 1);
  if (!KeyPattern.test(key)) fail('invalidKey', `${field}.key`);
  int(r['revision'], `${field}.revision`, 1, MaxRevision);
  localizedText(r['name'], `${field}.name`, SymbolLimits.nameMaxLength, true);
  localizedText(r['description'], `${field}.description`, SymbolLimits.descriptionMaxLength, false);
  const cat = str(r['categoryId'], `${field}.categoryId`, 64);
  if (cat !== '' && !CategoryIdPattern.test(cat)) fail('invalidKey', `${field}.categoryId`);
  oneOf(r['functionKind'], FunctionKindList, `${field}.functionKind`);
  oneOf(r['representation'], RepresentationKinds, `${field}.representation`);

  const graphics = checkList(r['graphics'], `${field}.graphics`, SymbolLimits.maxGraphics);
  if (graphics.length === 0) fail('noGraphics', `${field}.graphics`);
  graphics.forEach((g, i) => {
    checkGraphic(g, `${field}.graphics[${String(i)}]`);
  });

  const ids = new Set<string>();
  checkList(r['connections'], `${field}.connections`, SymbolLimits.maxConnections).forEach(
    (c, i) => {
      const cid = checkConnection(c, `${field}.connections[${String(i)}]`, grid);
      if (ids.has(cid)) fail('duplicateKey', `${field}.connections[${String(i)}].id`);
      ids.add(cid);
    },
  );

  const keys = new Set<string>();
  checkList(r['textSlots'], `${field}.textSlots`, SymbolLimits.maxTextSlots).forEach((t, i) => {
    const k = checkTextSlot(t, `${field}.textSlots[${String(i)}]`);
    if (keys.has(k)) fail('duplicateKey', `${field}.textSlots[${String(i)}].key`);
    keys.add(k);
  });

  checkList(r['keywords'], `${field}.keywords`, SymbolLimits.maxKeywords).forEach((k, i) => {
    str(k, `${field}.keywords[${String(i)}]`, SymbolLimits.keywordMaxLength, 1);
  });

  if (hasBridged)
    checkBridgedConnections(r['bridgedConnections'], `${field}.bridgedConnections`, ids);
  if (hasPaths) checkPotentialPaths(r['potentialPaths'], `${field}.potentialPaths`, ids);
  if (hasPathKinds) {
    checkPathContactKinds(r['pathContactKinds'], `${field}.pathContactKinds`, r['potentialPaths']);
  }
}

/** ADR 0090: nur mit ausdrücklichem `potentialPaths`, je Durchgang genau eine Kontaktart. */
function checkPathContactKinds(v: unknown, field: string, paths: unknown): void {
  if (!Array.isArray(paths)) fail('pathsMissing', field);
  if (!Array.isArray(v)) fail('notArray', field);
  if (v.length !== paths.length) fail('lengthMismatch', field);
  Array.from(v as readonly unknown[]).forEach((kind, i) => {
    oneOf(kind, ['NO', 'NC'] as const, `${field}[${String(i)}]`);
  });
}

function connectionRef(v: unknown, field: string, ids: ReadonlySet<string>): string {
  if (typeof v !== 'string') fail('notString', field);
  if (!ids.has(v)) fail('unknownConnection', field);
  return v;
}

/** ADR 0019: Gruppen ≥ 2 bekannter Anschluss-IDs, jede ID höchstens einmal über alle Gruppen. */
function checkBridgedConnections(v: unknown, field: string, ids: ReadonlySet<string>): void {
  const seen = new Set<string>();
  checkList(v, field, SymbolLimits.maxConnections).forEach((g, i) => {
    const at = `${field}[${String(i)}]`;
    const group = checkList(g, at, SymbolLimits.maxConnections);
    if (group.length < 2) fail('tooShort', at);
    group.forEach((c, j) => {
      const cid = connectionRef(c, `${at}[${String(j)}]`, ids);
      if (seen.has(cid)) fail('duplicateKey', `${at}[${String(j)}]`);
      seen.add(cid);
    });
  });
}

/** ADR 0019: Paare zweier verschiedener, bekannter Anschluss-IDs, kein Paar doppelt. */
function checkPotentialPaths(v: unknown, field: string, ids: ReadonlySet<string>): void {
  const seen = new Set<string>();
  const max = SymbolLimits.maxConnections * SymbolLimits.maxConnections;
  checkList(v, field, max).forEach((p, i) => {
    const at = `${field}[${String(i)}]`;
    const pair = checkList(p, at, 2);
    if (pair.length !== 2) fail('tooShort', at);
    const a = connectionRef(pair[0], `${at}[0]`, ids);
    const b = connectionRef(pair[1], `${at}[1]`, ids);
    if (a === b) fail('selfReference', at);
    const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    if (seen.has(key)) fail('duplicateKey', at);
    seen.add(key);
  });
}

/** Prüft eine Symboldefinition gegen das Anschlussraster `connectionGrid`. Wirft `ValidationFailure`. */
export function checkSymbolDefinition(
  value: unknown,
  connectionGrid: number,
  field = 'definition',
): void {
  if (!Number.isSafeInteger(connectionGrid) || connectionGrid < 1) {
    fail('invalidGrid', `${field}.connectionGrid`);
  }
  checkSymbolCommon(asRec(value, field), field, connectionGrid);
}

function symbolLibraryError(e: ValidationFailure): EcadError {
  return ecadError(
    'INVALID_SYMBOL_LIBRARY',
    { reason: e.reason, field: e.field },
    `invalid symbol library: ${e.reason} (${e.field})`,
  );
}

/**
 * Prüft rohes JSON als Symboldefinition (Symbol-Editor, Import). Fehler: `INVALID_SYMBOL_LIBRARY`.
 * Der Rückgabewert ist dieselbe Instanz wie die Eingabe (nur typisiert).
 */
export function validateSymbolDefinition(
  value: unknown,
  connectionGrid: number,
): EcadResult<SymbolDefinition> {
  try {
    checkSymbolDefinition(value, connectionGrid);
    return ok(value as SymbolDefinition);
  } catch (e) {
    if (e instanceof ValidationFailure) return err(symbolLibraryError(e));
    throw e;
  }
}

/** Entität `projectSymbol` (Projekt-Kopie einer Definition). */
export function checkProjectSymbol(value: unknown, field = 'projectSymbol'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'libraryId', 'libraryVersion', 'connectionGrid', 'definition'], field);
  if (typeof r['id'] !== 'string' || !IdPattern.test(r['id'])) fail('invalidId', `${field}.id`);
  const lib = str(r['libraryId'], `${field}.libraryId`, SymbolLimits.libraryIdMaxLength, 1);
  if (lib !== ProjectSymbolLibraryId && !LibraryIdPattern.test(lib)) {
    fail('invalidKey', `${field}.libraryId`);
  }
  const version = str(r['libraryVersion'], `${field}.libraryVersion`, 32);
  if (version !== '' && !VersionPattern.test(version))
    fail('invalidVersion', `${field}.libraryVersion`);
  const grid = int(r['connectionGrid'], `${field}.connectionGrid`, 1, SymbolLimits.maxExtent);
  checkSymbolDefinition(r['definition'], grid, `${field}.definition`);
}

export function validateProjectSymbol(value: unknown): EcadResult<void> {
  try {
    checkProjectSymbol(value);
    return ok(undefined);
  } catch (e) {
    if (e instanceof ValidationFailure) return err(symbolLibraryError(e));
    throw e;
  }
}

// --- Bibliotheksdatei ----------------------------------------------------------------------------

function checkLibraryFile(raw: unknown): void {
  const r = asRec(raw, 'library');
  checkKeys(
    r,
    [
      'format',
      'formatVersion',
      'libraryId',
      'version',
      'name',
      'license',
      'connectionGrid',
      'categories',
      'symbols',
    ],
    'library',
  );
  if (r['format'] !== SymbolLibraryFormat.id) fail('invalidFormat', 'library.format');
  const fv = int(r['formatVersion'], 'library.formatVersion', 1, 1_000_000);
  if (fv > SymbolLibraryFormat.version) fail('unsupportedVersion', 'library.formatVersion');
  const lib = str(r['libraryId'], 'library.libraryId', SymbolLimits.libraryIdMaxLength, 1);
  if (!LibraryIdPattern.test(lib)) fail('invalidKey', 'library.libraryId');
  // 'project' ist den Projektsymbolen vorbehalten (sonst würden Bibliotheks- und Eigensymbole vermischt)
  if (lib === ProjectSymbolLibraryId) fail('reservedId', 'library.libraryId');
  const version = str(r['version'], 'library.version', 32, 1);
  if (!VersionPattern.test(version)) fail('invalidVersion', 'library.version');
  localizedText(r['name'], 'library.name', SymbolLimits.nameMaxLength, true);
  str(r['license'], 'library.license', 100, 1);
  const grid = int(r['connectionGrid'], 'library.connectionGrid', 1, SymbolLimits.maxExtent);

  const categories = checkList(r['categories'], 'library.categories', SymbolLimits.maxCategories);
  const parents = new Map<string, string | null>();
  categories.forEach((c, i) => {
    const at = `library.categories[${String(i)}]`;
    const cr = asRec(c, at);
    checkKeys(cr, ['id', 'parentId', 'name', 'sortOrder'], at);
    const cid = str(cr['id'], `${at}.id`, 64, 1);
    if (!CategoryIdPattern.test(cid)) fail('invalidKey', `${at}.id`);
    if (parents.has(cid)) fail('duplicateKey', `${at}.id`);
    const parent = cr['parentId'];
    if (parent !== null) str(parent, `${at}.parentId`, 64, 1);
    localizedText(cr['name'], `${at}.name`, SymbolLimits.nameMaxLength, true);
    int(cr['sortOrder'], `${at}.sortOrder`, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    parents.set(cid, parent as string | null);
  });
  for (const [cid, parent] of parents) {
    if (parent === null) continue;
    if (!parents.has(parent)) fail('unknownReference', `library.categories.${cid}.parentId`);
    // Zyklus: Elternkette darf nach höchstens `parents.size` Schritten enden
    let cur: string | null | undefined = parent;
    let steps = 0;
    while (cur !== null && cur !== undefined) {
      if (cur === cid || ++steps > parents.size)
        fail('cycle', `library.categories.${cid}.parentId`);
      cur = parents.get(cur);
    }
  }

  const symbols = checkList(r['symbols'], 'library.symbols', SymbolLimits.maxSymbolsPerLibrary);
  const keys = new Set<string>();
  symbols.forEach((s, i) => {
    const at = `library.symbols[${String(i)}]`;
    checkSymbolDefinition(s, grid, at);
    const def = s as SymbolDefinition;
    if (keys.has(def.key)) fail('duplicateKey', `${at}.key`);
    keys.add(def.key);
    if (!parents.has(def.categoryId)) fail('unknownCategory', `${at}.categoryId`);
  });
}

/**
 * Prüft rohes JSON als Bibliotheksdatei: Format-ID und -Version, Limits, Kategorienbaum (Eltern
 * vorhanden, kein Zyklus), eindeutige Symbolschlüssel, bekannte Kategorie je Symbol und jede Definition
 * gegen das Raster der Bibliothek. Fehler: `INVALID_SYMBOL_LIBRARY` (`params.reason`, `params.field`).
 * Die Dateigröße prüft der Aufrufer vor dem Lesen (`SymbolLimits.libraryFileMaxBytes`).
 */
export function validateSymbolLibraryFile(raw: unknown): EcadResult<SymbolLibraryFile>;
/**
 * Ladetolerante Variante (ADR 0023): `strip` entfernt unbekannte Felder (auf einer Kopie) und liefert ihre
 * Pfade in `strippedFields`; `reject` verhält sich wie ohne Optionen (leere Warnliste).
 */
export function validateSymbolLibraryFile(
  raw: unknown,
  options: ExchangeFileOptions,
): EcadResult<TolerantResult<SymbolLibraryFile>>;
export function validateSymbolLibraryFile(
  raw: unknown,
  options?: ExchangeFileOptions,
): EcadResult<SymbolLibraryFile> | EcadResult<TolerantResult<SymbolLibraryFile>> {
  try {
    if (options === undefined) {
      checkLibraryFile(raw);
      return ok(raw as SymbolLibraryFile);
    }
    const r = runTolerantCheck(raw, options.unknownFields, checkLibraryFile);
    return ok({ value: r.value as SymbolLibraryFile, strippedFields: r.strippedFields });
  } catch (e) {
    if (e instanceof ValidationFailure) return err(symbolLibraryError(e));
    throw e;
  }
}
