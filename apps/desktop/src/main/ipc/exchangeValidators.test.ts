import {
  ExchangeIpcInvokeChannels,
  ExportJobLimits,
  type ExchangeIpcInvokeChannel,
} from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { exchangeRequestValidators } from './exchangeValidators';

const page = { pageId: 'p1', sheetWidth: 29_700, sheetHeight: 21_000, items: [] };
const sheet = {
  name: 'Stückliste',
  columns: [{ header: 'Menge', width: 10, editable: false }],
  rows: [[{ kind: 'number', value: '2' }], [null]],
};
const entry = { kind: 'device', id: 'd1', designation: '-K1', info: '', text: 'Pumpe' };
const begin = {
  target: 'pdf',
  pageCount: 2,
  title: 'Projekt',
  suggestedName: 'Projekt',
  fileNames: [],
  dxf: null,
};
const dxfBegin = {
  target: 'dxf',
  pageCount: 2,
  title: 'P',
  suggestedName: 'P',
  fileNames: ['1', '2'],
  dxf: { layerNames: { l1: 'Grafik' }, frameLayerName: 'Rahmen', scale: 1 },
};

const valid: Record<ExchangeIpcInvokeChannel, readonly unknown[]> = {
  'export:begin': [begin, dxfBegin],
  'export:append': [
    { token: 't', type: 'pages', pages: [page] },
    { token: 't', type: 'png', images: [new Uint8Array(4)] },
  ],
  'export:finish': [
    { token: 't', bookmarks: [{ title: 'A', pageIndex: 0, children: [] }] },
    { token: 't', bookmarks: [] },
  ],
  'export:cancel': [{ token: 't' }],
  'report:export-xlsx': [{ sheet, suggestedName: 'S' }],
  'dxf:import': [undefined, {}],
  'labels:export': [{ model: { entries: [entry] }, language: 'de', suggestedName: 'B' }],
  'labels:import': [undefined],
  'project-json:export': [undefined],
  'project-json:import': [undefined],
};

const deep = (levels: number): unknown =>
  levels === 0 ? [] : [{ title: 'x', pageIndex: 0, children: deep(levels - 1) }];

const invalid: Record<ExchangeIpcInvokeChannel, readonly unknown[]> = {
  'export:begin': [
    undefined,
    { ...begin, target: 'exe' },
    { ...begin, pageCount: 0 },
    { ...begin, pageCount: ExportJobLimits.maxPages + 1 },
    { ...begin, fileNames: ['a'] },
    { ...begin, path: 'C:/x.pdf' },
    { ...begin, dxf: dxfBegin.dxf },
    { ...dxfBegin, fileNames: ['1'] },
    { ...dxfBegin, fileNames: ['..\\x', '2'] },
    { ...dxfBegin, fileNames: ['a/b', '2'] },
    { ...dxfBegin, dxf: null },
    { ...dxfBegin, dxf: { ...dxfBegin.dxf, scale: 1.5 } },
    { ...dxfBegin, dxf: { ...dxfBegin.dxf, extra: 1 } },
  ],
  'export:append': [
    { token: 't', type: 'pages', pages: [] },
    { token: 't', type: 'pages', pages: Array.from({ length: 21 }, () => page) },
    { token: 't', type: 'pages', pages: [{ ...page, path: 'x' }] },
    { token: 't', type: 'pages', pages: [{ ...page, sheetWidth: -1 }] },
    { token: 't', type: 'png', images: ['abc'] },
    { token: 't', type: 'png', images: [new Uint8Array(1)], pages: [page] },
    { token: 5, type: 'pages', pages: [page] },
    { token: 't', type: 'svg', pages: [page] },
  ],
  'export:finish': [
    { token: 't' },
    { token: 't', bookmarks: [{ title: 'A', pageIndex: -1 }] },
    { token: 't', bookmarks: [{ title: 'A', pageIndex: 0, url: 'x' }] },
    { token: 't', bookmarks: deep(13) },
  ],
  'export:cancel': [{}, { token: 't', all: true }],
  'report:export-xlsx': [
    { sheet, suggestedName: 'S', path: 'x' },
    { sheet: { ...sheet, extra: 1 }, suggestedName: 'S' },
    { sheet: { ...sheet, columns: [] }, suggestedName: 'S' },
    { sheet: { ...sheet, rows: [[null, null]] }, suggestedName: 'S' },
    { sheet: { ...sheet, rows: [[{ kind: 'formula', value: '=1' }]] }, suggestedName: 'S' },
  ],
  'dxf:import': [{ path: 'x' }],
  'labels:export': [
    { model: { entries: [{ ...entry, kind: 'wire' }] }, language: 'de', suggestedName: 'B' },
    { model: { entries: [] }, language: 'fr', suggestedName: 'B' },
    { model: { entries: [{ ...entry, path: 'x' }] }, language: 'de', suggestedName: 'B' },
  ],
  'labels:import': [{ path: 'x' }],
  'project-json:export': [{ path: 'x' }],
  'project-json:import': [{ path: 'x' }],
};

describe('Validatoren der Austausch-Kanäle', () => {
  it.each(Object.values(ExchangeIpcInvokeChannels))('%s: gültig und ungültig', (channel) => {
    for (const payload of valid[channel]) {
      expect(exchangeRequestValidators[channel](payload).ok).toBe(true);
    }
    for (const [i, payload] of invalid[channel].entries()) {
      expect(exchangeRequestValidators[channel](payload), `Fall ${String(i)}`).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
    }
  });

  it('ersetzt einen unbrauchbaren Dateinamenvorschlag', () => {
    expect(
      exchangeRequestValidators['export:begin']({ ...begin, suggestedName: '../x' }),
    ).toMatchObject({ ok: true, value: { suggestedName: 'export' } });
  });
});

describe('Excel-Grenzen', () => {
  const check = (rows: unknown) =>
    exchangeRequestValidators['report:export-xlsx']({
      sheet: { ...sheet, rows },
      suggestedName: 'S',
    });

  it('nennt bei zu vielen Zeilen Zahl und Grenze', () => {
    const rows = Array.from({ length: 100_000 }, () => [null]);
    expect(check(rows)).toMatchObject({
      ok: false,
      error: { params: { reason: 'exportTooManyRows', count: 100_000, limit: 99_999 } },
    });
    expect(check(rows.slice(1)).ok).toBe(true);
  });

  it('ebenso bei zu vielen Zellen', () => {
    const rows = Array.from({ length: 50_001 }, () => Array.from({ length: 20 }, () => null));
    expect(check(rows)).toMatchObject({
      ok: false,
      error: { params: { reason: 'exportTooManyCells', count: 1_000_020, limit: 1_000_000 } },
    });
  });
});
