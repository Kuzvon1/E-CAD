/**
 * Austausch-CSV der SPS-Belegung (ADR 0042, Contracts `WritePlcCsv`/`ReadPlcCsv`): eine Zeile je Kanal,
 * Baugruppe ohne Kanäle = eine Zeile mit leerem Kanal.
 */
import type {
  CsvTable,
  PlcCsvColumn,
  PlcExchangeChannel,
  PlcExchangeModel,
  PlcExchangeModule,
  PlcSignalType,
  ReadPlcCsv,
  TabularCell,
  WritePlcCsv,
} from '@ecad/core';
import {
  PlcCsvColumns,
  PlcExchangeLimits,
  PlcLimits,
  PlcSignalTypeInfo,
  ecadError,
  err,
  formatPlcAddress,
  ok,
  parsePlcAddress,
  validatePlcExchange,
} from '@ecad/core';
import { serializeCsv } from '../csv';
import { parseCsvFile } from '../import/csvParse';
import { formatExchangeDesignation, parseExchangeDesignation } from './designation';
import { protectCell, unprotectCell } from './spreadsheet';
import { Problems, fileProblem, problemFromError } from './problems';
import type { PlcImportProblemCode } from './problems';

const Columns = Object.keys(PlcCsvColumns) as PlcCsvColumn[];

const SignalCodes: Readonly<Record<PlcSignalType, string>> = {
  digitalInput: 'DI',
  digitalOutput: 'DO',
  analogInput: 'AI',
  analogOutput: 'AO',
};

export const writePlcCsv: WritePlcCsv = (model, options) => {
  const checked = validatePlcExchange(model);
  if (!checked.ok) return err(checked.error);
  const rows: string[][] = [];
  for (const station of model.stations) {
    for (const module of station.modules) {
      const designation = formatExchangeDesignation(module.designation);
      const dotted = formatExchangeDesignation(module.designation, 'dotSeparated');
      const base: Partial<Record<PlcCsvColumn, string>> = {
        station: station.name,
        controller: station.controller ?? '',
        rack: String(module.rack),
        slot: String(module.slot),
        module: designation,
      };
      const push = (cells: Partial<Record<PlcCsvColumn, string>>): void => {
        rows.push(Columns.map((key) => protectCell(cells[key] ?? '')));
      };
      if (module.channels.length === 0) push(base);
      for (const c of module.channels) {
        // Die Schlüssel folgen der Projektschreibweise des Kennzeichens.
        const info =
          options.info[`${designation}|${c.name}`] ?? options.info[`${dotted}|${c.name}`];
        push({
          ...base,
          channel: c.name,
          signalType: SignalCodes[c.signalType],
          address: formatPlcAddress(c.signalType, c.address, options.addressStyle),
          tagName: c.tagName,
          comment: c.comment,
          signal: c.signal,
          // Mit Leerzeichen, sonst liest eine Tabellenkalkulation `9,10` als Zahl.
          terminals: c.terminals.join(', '),
          fieldDevices: info?.fieldDevices ?? '',
          path: info?.path ?? '',
        });
      }
    }
  }
  const table: CsvTable = {
    header: Columns.map((key) => PlcCsvColumns[key][options.language]),
    rows,
  };
  const bytes = serializeCsv(table, options.dialect);
  if (!bytes.ok) return bytes;
  if (bytes.value.length > PlcExchangeLimits.maxFileBytes) {
    return err(
      ecadError(
        'VALIDATION_FAILED',
        { reason: 'fileTooLarge' },
        'PLC CSV exceeds the import limit',
      ),
    );
  }
  return ok(bytes.value);
};

/** Trennzeichen aus der Kopfzeile: Kein Spaltenkopf enthält `;`, `,` oder Tabulator. */
function headerSeparator(bytes: Uint8Array): ';' | ',' | '\t' {
  const counts = { 0x3b: 0, 0x2c: 0, 0x09: 0 };
  for (const b of bytes) {
    if (b === 0x0a || b === 0x0d) break;
    if (b === 0x3b || b === 0x2c || b === 0x09) counts[b]++;
  }
  if (counts[0x2c] > counts[0x3b] && counts[0x2c] >= counts[0x09]) return ',';
  return counts[0x09] > counts[0x3b] ? '\t' : ';';
}

/** `parseCsvFile` liefert nur Textzellen. */
const textOf = (cell: TabularCell): string => (cell.kind === 'text' ? cell.value : '');

const patterns = {
  station: new RegExp(PlcLimits.namePattern),
  controller: new RegExp(PlcLimits.namePattern),
  channel: new RegExp(PlcLimits.channelNamePattern),
  tagName: new RegExp(PlcLimits.tagNamePattern),
  comment: new RegExp(PlcLimits.textPattern),
  signal: new RegExp(PlcLimits.textPattern),
};
const terminalPattern = new RegExp(PlcLimits.terminalNamePattern);

interface ModuleDraft {
  readonly row: number;
  readonly station: string;
  readonly module: PlcExchangeModule & { readonly channels: PlcExchangeChannel[] };
  readonly channelNames: Set<string>;
  readonly terminals: Set<string>;
  emptyRow: boolean;
}

export const readPlcCsv: ReadPlcCsv = (bytes) => {
  if (bytes.length > PlcExchangeLimits.maxFileBytes) {
    return fileProblem('fileTooLarge', { limit: PlcExchangeLimits.maxFileBytes });
  }
  const parsed = parseCsvFile(bytes, { sheetName: 'plc', separator: headerSeparator(bytes) });
  if (!parsed.ok) return problemFromError(parsed.error, 'unreadable');
  const problems = new Problems();
  for (const w of parsed.value.warnings) {
    if (w.code === 'decodedAsWindows1252') problems.warn(null, 'decodedAsWindows1252');
  }
  const rows = parsed.value.sheets[0]?.rows ?? [];
  const header = rows[0];
  if (header === undefined || header.length === 0) return fileProblem('emptyFile');

  // Ohne BOM kann die Datei von einer Tabellenkalkulation stammen, die fremde Zeichen als `?` speichert.
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

  const index = new Map<PlcCsvColumn, number>();
  header.forEach((cell, i) => {
    const text = unprotectCell(cell === null ? '' : textOf(cell)).trim();
    if (text === '') return;
    const lower = text.toLowerCase();
    const key = Columns.find((k) => {
      const c = PlcCsvColumns[k];
      return c.de.toLowerCase() === lower || c.en.toLowerCase() === lower;
    });
    if (key === undefined) problems.warn(1, 'unknownColumn', { column: text });
    else if (index.has(key)) problems.error(1, 'duplicateColumn', { column: text });
    else index.set(key, i);
  });
  for (const key of Columns) {
    if (!PlcCsvColumns[key].info && !index.has(key)) {
      problems.error(1, 'missingColumn', { column: PlcCsvColumns[key].de });
    }
  }
  if (problems.failed) return { ok: false, problems: problems.errors };

  const stations = new Map<string, { controller: string; modules: ModuleDraft[] }>();
  const modules = new Map<string, ModuleDraft>();

  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r] ?? [];
    if (cells.every((c) => c === null)) continue;
    const row = r + 1;
    const get = (key: PlcCsvColumn): string => {
      const i = index.get(key);
      const cell = i === undefined ? null : (cells[i] ?? null);
      return cell === null ? '' : unprotectCell(textOf(cell));
    };
    const bad = (code: PlcImportProblemCode, key: PlcCsvColumn, value = get(key)): void => {
      problems.error(row, code, {
        column: PlcCsvColumns[key].de,
        value: value.slice(0, 80),
      });
    };
    const text = (key: keyof typeof patterns, optional: boolean): string => {
      const value = get(key);
      if (optional && value === '') return value;
      if (value === '') bad('missingValue', key);
      else if (value.length > PlcLimits.textMaxLength || !patterns[key].test(value)) {
        bad('invalidValue', key);
      }
      return value;
    };
    const integer = (key: 'rack' | 'slot'): number => {
      const value = get(key).trim();
      const n = /^\d{1,3}$/.test(value) ? Number(value) : Number.NaN;
      const max = key === 'rack' ? PlcLimits.maxRack : PlcLimits.maxSlot;
      if (!(n <= max)) bad('invalidValue', key);
      return n;
    };

    const rack = integer('rack');
    const slot = integer('slot');
    const designation = parseExchangeDesignation(get('module').trim());
    if (designation === null) {
      bad(get('module') === '' ? 'missingValue' : 'invalidDesignation', 'module');
      continue;
    }
    const id = formatExchangeDesignation(designation);
    let draft = modules.get(id);
    // Eine Baugruppe steht in genau einer Station; die Zeile zählt sonst nicht weiter.
    if (draft !== undefined && draft.station !== get('station')) {
      problems.error(row, 'contradictoryModule', { module: id, firstRow: draft.row });
      continue;
    }
    const stationName = text('station', true);
    const controller = text('controller', true);
    if (stationName === '' && controller !== '') bad('contradictoryStation', 'controller');
    let station = stations.get(stationName);
    if (station === undefined) {
      station = { controller, modules: [] };
      stations.set(stationName, station);
    } else if (station.controller !== controller) {
      bad('contradictoryStation', 'controller');
    }

    if (draft === undefined) {
      draft = {
        row,
        station: stationName,
        module: { designation, rack, slot, channels: [] },
        channelNames: new Set(),
        terminals: new Set(),
        emptyRow: false,
      };
      modules.set(id, draft);
      station.modules.push(draft);
    } else if (!Object.is(draft.module.rack, rack) || !Object.is(draft.module.slot, slot)) {
      problems.error(row, 'contradictoryModule', { module: id, firstRow: draft.row });
    }

    const channelKeys = ['channel', 'signalType', 'address', 'tagName', 'comment'] as const;
    const emptyChannel = [...channelKeys, 'signal' as const, 'terminals' as const].every(
      (key) => get(key) === '',
    );
    if (emptyChannel) {
      // Baugruppe ohne Kanäle: genau eine solche Zeile.
      if (draft.emptyRow || draft.module.channels.length > 0) {
        bad('missingValue', 'channel');
      }
      draft.emptyRow = true;
      continue;
    }
    if (draft.emptyRow) bad('contradictoryModule', 'channel');

    const name = text('channel', false);
    if (draft.channelNames.has(name)) bad('duplicateChannel', 'channel');
    draft.channelNames.add(name);

    const code = get('signalType').trim().toUpperCase();
    const signalType = (Object.keys(SignalCodes) as PlcSignalType[]).find(
      (t) => SignalCodes[t] === code,
    );
    if (signalType === undefined) bad('unknownSignalType', 'signalType');

    let address: PlcExchangeChannel['address'] = null;
    if (get('address').trim() !== '') {
      const result = parsePlcAddress(get('address'));
      if (!result.ok) bad('invalidAddress', 'address');
      else if (signalType !== undefined) {
        const info = PlcSignalTypeInfo[signalType];
        if (result.value.area !== info.area || result.value.bits !== info.bits) {
          bad('addressMismatch', 'address');
        }
        address = result.value.address;
      }
    }

    const lossy = (['station', 'controller', ...channelKeys, 'signal', 'terminals'] as const).find(
      (key) => !hasBom && get(key).includes('?'),
    );
    if (lossy !== undefined) {
      problems.warn(row, 'charactersLost', {
        column: PlcCsvColumns[lossy].de,
        value: get(lossy).slice(0, 80),
      });
    }

    const terminalText = get('terminals');
    // So schreibt ECAD Studio nie: vermutlich eine als Dezimalzahl gespeicherte Liste (`9,10` → `9,1`).
    if (/^\d+,\d+$/.test(terminalText)) {
      problems.warn(row, 'terminalsReadAsNumber', { value: terminalText });
    }
    const terminals = terminalText === '' ? [] : terminalText.split(',').map((t) => t.trim());
    if (
      terminals.length > PlcLimits.maxTerminalsPerChannel ||
      terminals.some((t) => !terminalPattern.test(t))
    ) {
      bad('invalidValue', 'terminals');
    }
    for (const t of terminals) {
      if (draft.terminals.has(t)) bad('duplicateTerminal', 'terminals', t);
      draft.terminals.add(t);
    }

    draft.module.channels.push({
      name,
      signalType: signalType ?? 'digitalInput',
      address,
      tagName: text('tagName', true),
      comment: text('comment', true),
      signal: text('signal', true),
      terminals,
    });
  }
  if (problems.errors.length > 0) return { ok: false, problems: problems.errors };

  // Baugruppen ohne Station stehen im Modell zuletzt, auch wenn die Datei umsortiert wurde.
  const ordered = [...stations].sort(([a], [b]) => Number(a === '') - Number(b === ''));
  const model: PlcExchangeModel = {
    stations: ordered.map(([name, s]) => ({
      name,
      controller: s.controller === '' ? null : s.controller,
      modules: s.modules.map((d) => d.module),
    })),
  };
  const checked = validatePlcExchange(model);
  if (!checked.ok) return problemFromError(checked.error, 'invalidModel');
  return { ok: true, value: { model: checked.value, warnings: problems.warnings } };
};
