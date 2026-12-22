import { describe, expect, it } from 'vitest';
import { ExportJobLimits, PdfLimits, ReportExportLimits } from '@ecad/core';
import { validateDisplayPages, validatePdfExportRequest } from '../src/index';
import { allCommandsPage, stroke } from './helpers';

const valid = () => ({
  pages: [allCommandsPage()],
  title: 'Klemmenplan',
  bookmarks: [{ title: '-X1', pageIndex: 0 }],
  suggestedName: 'Klemmenplan Förderband',
});

/** Tiefe Kopie mit Änderung an einem Befehl der zweiten Gruppe. */
function withCommand(command: unknown) {
  const req = JSON.parse(JSON.stringify(valid())) as {
    pages: { items: { commands: unknown[] }[] }[];
  };
  const items = req.pages[0]?.items;
  if (items?.[1]) items[1].commands[0] = command;
  return req;
}

function reasonOf(payload: unknown): unknown {
  const r = validatePdfExportRequest(payload);
  if (r.ok) return 'ok';
  expect(r.error.code).toBe('VALIDATION_FAILED');
  expect(r.error.messageKey).toBe('errors.VALIDATION_FAILED');
  return r.error.params?.['reason'];
}

describe('validatePdfExportRequest', () => {
  it('gültige Nutzlast → gleichwertige, bereinigte Kopie', () => {
    const input = { ...valid(), extra: 'weg' };
    const r = validatePdfExportRequest(input);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toEqual(valid());
      expect(r.value.pages[0]).not.toBe(input.pages[0]);
      expect(Object.keys(r.value)).toEqual(['pages', 'title', 'bookmarks', 'suggestedName']);
    }
  });

  it('ungültiger Dateiname → report', () => {
    const r = validatePdfExportRequest({ ...valid(), suggestedName: '..\\..\\boot' });
    expect(r.ok && r.value.suggestedName).toBe('report');
  });

  it('Pfad im Fehler zeigt auf das Feld', () => {
    const r = validatePdfExportRequest(
      withCommand({ op: 'line', x1: 1.5, y1: 0, x2: 0, y2: 0, stroke }),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.params?.['path']).toBe('pages[0].items[1].commands[0].x1');
      expect(r.error.detail).toContain('integer expected');
    }
  });

  it.each([
    ['kein Objekt', 'x', 'notObject'],
    ['Seiten fehlen', { ...valid(), pages: undefined }, 'notArray'],
    ['keine Seiten', { ...valid(), pages: [] }, 'noPages'],
    ['Titel fehlt', { ...valid(), title: undefined }, 'notString'],
    [
      'Titel zu lang',
      { ...valid(), title: 'x'.repeat(ReportExportLimits.titleMaxLength + 1) },
      'tooLong',
    ],
    [
      'Lesezeichen außerhalb',
      { ...valid(), bookmarks: [{ title: 'a', pageIndex: 1 }] },
      'outOfRange',
    ],
    [
      'Lesezeichen negativ',
      { ...valid(), bookmarks: [{ title: 'a', pageIndex: -1 }] },
      'outOfRange',
    ],
    [
      'Blattgröße 0',
      { ...valid(), pages: [{ ...allCommandsPage(), sheetWidth: 0 }] },
      'outOfRange',
    ],
    [
      'Blattgröße Kommazahl',
      { ...valid(), pages: [{ ...allCommandsPage(), sheetHeight: 297.5 }] },
      'notInteger',
    ],
    ['unbekannte op', withCommand({ op: 'bezier' }), 'unknownOp'],
    [
      'Nicht-Ganzzahl',
      withCommand({ op: 'line', x1: 0, y1: 0, x2: 1e-3, y2: 0, stroke }),
      'notInteger',
    ],
    ['NaN', withCommand({ op: 'circle', cx: NaN, cy: 0, r: 1, stroke, fill: null }), 'notInteger'],
    [
      'Farbe',
      withCommand({ op: 'rect', x: 0, y: 0, width: 1, height: 1, stroke: null, fill: 'red' }),
      'invalidColor',
    ],
    [
      'Linienart',
      withCommand({
        op: 'line',
        x1: 0,
        y1: 0,
        x2: 1,
        y2: 0,
        stroke: { ...stroke, lineType: 'wavy' },
      }),
      'invalidValue',
    ],
    [
      'Polylinie ungerade',
      withCommand({ op: 'polyline', points: [0, 0, 1], closed: false, stroke, fill: null }),
      'invalidPoints',
    ],
    [
      'Radius negativ',
      withCommand({ op: 'circle', cx: 0, cy: 0, r: -1, stroke, fill: null }),
      'outOfRange',
    ],
    [
      'Bogen > 360°',
      withCommand({ op: 'arc', cx: 0, cy: 0, r: 1, startAngle: 0, sweepAngle: 400_000, stroke }),
      'outOfRange',
    ],
    [
      'Text ohne Höhe',
      withCommand({
        op: 'text',
        x: 0,
        y: 0,
        text: 'a',
        height: 0,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        color: '#000000',
        scaleX: 1,
      }),
      'outOfRange',
    ],
    [
      'scaleX > 1',
      withCommand({
        op: 'text',
        x: 0,
        y: 0,
        text: 'a',
        height: 1,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        color: '#000000',
        scaleX: 2,
      }),
      'outOfRange',
    ],
    [
      'Schrift unbekannt',
      withCommand({
        op: 'text',
        x: 0,
        y: 0,
        text: 'a',
        height: 1,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'comic',
        color: '#000000',
        scaleX: 1,
      }),
      'invalidValue',
    ],
    ['Befehl null', withCommand(null), 'notObject'],
  ])('%s → VALIDATION_FAILED', (_name, payload, reason) => {
    expect(reasonOf(payload)).toBe(reason);
  });

  it('zu viele Seiten', () => {
    const page = { pageId: 'p', sheetWidth: 100, sheetHeight: 100, items: [] };
    expect(
      reasonOf({ ...valid(), pages: Array.from({ length: PdfLimits.maxPages + 1 }, () => page) }),
    ).toBe('tooManyPages');
  });

  it('zu viele Befehle auf einer Seite', () => {
    const cmd = { op: 'line', x1: 0, y1: 0, x2: 1, y2: 1, stroke };
    const commands = Array.from({ length: PdfLimits.maxCommandsPerPage + 1 }, () => cmd);
    const page = {
      pageId: 'p',
      sheetWidth: 100,
      sheetHeight: 100,
      items: [
        {
          source: { type: 'report' },
          layerId: null,
          bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
          commands,
        },
      ],
    };
    expect(reasonOf({ ...valid(), pages: [page], bookmarks: [] })).toBe('tooManyCommands');
  });
});

describe('validateDisplayPages', () => {
  const reason = (payload: unknown): unknown => {
    const r = validateDisplayPages(payload);
    return r.ok ? 'ok' : r.error.params?.['reason'];
  };
  it('liefert eine bereinigte Kopie', () => {
    const r = validateDisplayPages([{ ...allCommandsPage(), extra: 1 }]);
    expect(r.ok && r.value).toEqual([allCommandsPage()]);
  });
  it('Grenzen je append und ungültige Werte', () => {
    expect(reason('x')).toBe('notArray');
    expect(reason([])).toBe('noPages');
    const page = allCommandsPage();
    const many = Array.from({ length: ExportJobLimits.maxPagesPerAppend + 1 }, () => page);
    expect(reason(many)).toBe('tooManyPages');
    expect(reason([{ ...page, sheetWidth: 1.5 }])).toBe('notInteger');
    const line = { op: 'line', x1: 0, y1: 0, x2: 1, y2: 1, stroke };
    const half = {
      ...page,
      items: [
        {
          ...page.items[0],
          commands: Array.from(
            { length: ExportJobLimits.maxCommandsPerAppend / 2 + 1 },
            () => line,
          ),
        },
      ],
    };
    expect(reason([half, half])).toBe('tooManyCommands');
  });
});

describe('validatePdfExportRequest: Lesezeichenbaum (M9)', () => {
  it('behält Untereinträge und prüft deren Seitenindex', () => {
    const child = { title: 'b', pageIndex: 0 };
    const request = { ...valid(), bookmarks: [{ title: 'a', pageIndex: 0, children: [child] }] };
    const r = validatePdfExportRequest(request);
    expect(r.ok && r.value.bookmarks).toEqual(request.bookmarks);
    const bad = { title: 'a', pageIndex: 0, children: [{ title: 'b', pageIndex: 1 }] };
    expect(reasonOf({ ...valid(), bookmarks: [bad] })).toBe('outOfRange');
  });
});
