import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { PageDisplayList } from '@ecad/core';
import { writePdf } from '../src/index';
import { pdfDate, subsetTag } from '../src/pdf/writer';
import { fmt } from '../src/pdf/content';
import { parseTrueType } from '../src/pdf/truetype';
import {
  allCommandsPage,
  expectGoldenBytes,
  item,
  latin1,
  notoSans,
  parsePdf,
  pdfInput,
  stroke,
  streamOf,
} from './helpers';

function write(...args: Parameters<typeof pdfInput>): Uint8Array {
  const r = writePdf(pdfInput(...args));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Berichtsseite: Tabelle mit 40 Zeilen × 8 Spalten (typischer Klemmenplan). */
function reportPage(index: number): PageDisplayList {
  const commands: PageDisplayList['items'][number]['commands'][number][] = [];
  for (let r = 0; r <= 40; r++) {
    commands.push({
      op: 'line',
      x1: 2000,
      y1: 3000 + r * 600,
      x2: 40000,
      y2: 3000 + r * 600,
      stroke,
    });
  }
  for (let c = 0; c <= 8; c++) {
    commands.push({
      op: 'line',
      x1: 2000 + c * 4750,
      y1: 3000,
      x2: 2000 + c * 4750,
      y2: 27000,
      stroke,
    });
  }
  for (let r = 0; r < 40; r++) {
    const row = [
      `-X${index + 1}`,
      String(r + 1),
      'Klemme',
      `-K${r}:13`,
      '2,5 mm²',
      'Größe',
      'Ω µ ±',
      'Bemerkung',
    ];
    row.forEach((t, c) => {
      commands.push({
        op: 'text',
        x: 2100 + c * 4750,
        y: 3450 + r * 600,
        text: t,
        height: 250,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        color: '#000000',
        scaleX: 1,
      });
    });
  }
  return {
    pageId: `report:terminalPlan:${index}`,
    sheetWidth: 42000,
    sheetHeight: 29700,
    items: [item(commands)],
  };
}

describe('writePdf', () => {
  it('Golden: alle Befehlsarten unkomprimiert bytegleich', () => {
    const bytes = write([allCommandsPage()]);
    expectGoldenBytes('all-commands.pdf', bytes);
  });

  it('zweimal erzeugt → bytegleich (keine Zeitstempel, keine /ID)', () => {
    const a = write([allCommandsPage()]);
    const b = write([allCommandsPage()]);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const s = latin1(a);
    expect(s).not.toContain('/ID');
    expect(s).not.toContain('/CreationDate');
    expect(s).not.toContain('/ModDate');
  });

  it('Struktur: xref, Seitengröße A3 quer, Schrift, Lesezeichen', () => {
    const pdf = parsePdf(write([allCommandsPage()]));
    expect(pdf.trailer).toContain('/Root 1 0 R');
    expect(pdf.trailer).toContain('/Info 3 0 R');
    expect(pdf.objects.get(1)?.dict).toContain('/Outlines');
    expect(pdf.objects.get(2)?.dict).toContain('/Kids [4 0 R] /Count 1');
    expect(pdf.objects.get(4)?.dict).toContain('/MediaBox [0 0 1190.551 841.89]');
    const type0 = pdf.objects.get(6)?.dict ?? '';
    expect(type0).toMatch(
      /\/Subtype \/Type0 \/BaseFont \/[A-Z]{6}\+NotoSans-Regular \/Encoding \/Identity-H/,
    );
    expect(pdf.objects.get(7)?.dict).toContain('/CIDToGIDMap /Identity');
    expect(pdf.objects.get(9)?.dict).toContain('/Length1');
    const outline = pdf.objects.get(12)?.dict ?? '';
    expect(outline).toContain('/Dest [4 0 R /Fit]');
    expect(pdf.objects.size).toBe(12);
  });

  it('Inhalt: Seitentransformation, Linienarten, Text als Glyph-IDs', () => {
    const pdf = parsePdf(write([allCommandsPage()]));
    const content = latin1(streamOf(pdf, 5));
    expect(content.startsWith('q\n0.028346457 0 0 -0.028346457 0 841.89 cm\n0 J 1 j\n')).toBe(true);
    expect(content).toContain('[420 210] 0 d'); // dashed 12/6 × 35
    expect(content).toContain('[35 140] 0 d'); // dotted
    expect(content).toContain('[300 100 25 100] 0 d'); // dashDot × 25
    expect(content).toContain('[300 100 25 100 25 100] 0 d');
    expect(content).toContain('0.8 0 0 RG');
    expect(content).toContain('24000 2000 3000 2000 re f');
    expect(content).toContain(' c ');
    // Schriftgröße = Versalhöhe / 0,72
    expect(content).toContain(`/F1 ${fmt(350 / 0.72)} Tf`);
    // 90° gedreht: Textmatrix [0 1 1 0 …] (y unten, Spiegelung)
    expect(content).toContain('0 1 1 0 5000 20000 Tm');
    // scaleX
    expect(content).toContain('0.5 0 0 -1 15000 20000 Tm');
  });

  it('Ausrichtung über echte Glyphbreiten (rechts/Mitte)', () => {
    const font = parseTrueType(notoSans());
    const text = 'Rechts ÄÖÜ äöü ß';
    let adv = 0;
    for (const ch of text)
      adv += font.advances[font.glyphForCodePoint(ch.codePointAt(0) ?? 0)] ?? 0;
    const width = (adv / 1000) * (350 / 0.72);
    const pdf = parsePdf(write([allCommandsPage()]));
    const content = latin1(streamOf(pdf, 5));
    expect(content).toContain(`1 0 0 -1 ${fmt(40000 - width)} 10000 Tm`);
  });

  it('ToUnicode: Text bleibt kopierbar (Umlaute, ß, ², µ, Ω, °)', () => {
    const pdf = parsePdf(write([allCommandsPage()]));
    const cmap = latin1(streamOf(pdf, 10));
    for (const [gid, uni] of [
      [134, '00C4'],
      [161, '00DF'],
      [116, '00B2'],
      [119, '00B5'],
      [373, '03A9'],
      [114, '00B0'],
      [115, '00B1'],
    ] as const) {
      expect(cmap).toContain(`<${gid.toString(16).toUpperCase().padStart(4, '0')}> <${uni}>`);
    }
  });

  it('/W stimmt mit hmtx überein', () => {
    const pdf = parsePdf(write([allCommandsPage()]));
    const w = /\/W \[(.*?)\] \/CIDToGIDMap/.exec(pdf.objects.get(7)?.dict ?? '')?.[1] ?? '';
    const font = parseTrueType(notoSans());
    const re = /(\d+) \[([\d. ]+)\]/g;
    let m: RegExpExecArray | null;
    let count = 0;
    while ((m = re.exec(w)) !== null) {
      const start = Number(m[1]);
      (m[2] ?? '').split(' ').forEach((v, i) => {
        expect(Number(v)).toBe(font.advances[start + i]);
        count++;
      });
    }
    expect(count).toBeGreaterThan(30);
  });

  it('Teilmenge enthält nur genutzte Glyphen', () => {
    const page: PageDisplayList = {
      pageId: 'p',
      sheetWidth: 21000,
      sheetHeight: 29700,
      items: [
        item([
          {
            op: 'text',
            x: 1000,
            y: 1000,
            text: 'Ä',
            height: 350,
            rotation: 0,
            hAlign: 'left',
            vAlign: 'baseline',
            font: 'standard',
            color: '#000000',
            scaleX: 1,
          },
        ]),
      ],
    };
    const pdf = parsePdf(write([page], { bookmarks: [] }));
    const fontFile = streamOf(pdf, 9);
    const sub = parseTrueType(fontFile);
    const withOutline: number[] = [];
    for (let g = 0; g < sub.numGlyphs; g++) {
      if ((sub.glyphOffsets[g + 1] ?? 0) > (sub.glyphOffsets[g] ?? 0)) withOutline.push(g);
    }
    expect(withOutline).toEqual([0, 36, 106, 134]);
    expect(pdf.objects.get(6)?.dict).toContain(`/${subsetTag([0, 36, 106, 134])}+NotoSans-Regular`);
  });

  it('Teilmenge ≤ 15 % der Schrift bei einer Berichtsseite', () => {
    const pdf = parsePdf(write([reportPage(0)], { bookmarks: [] }));
    const len1 = Number(/\/Length1 (\d+)/.exec(pdf.objects.get(9)?.dict ?? '')?.[1]);
    expect(len1).toBeGreaterThan(0);
    expect(len1).toBeLessThanOrEqual(notoSans().length * 0.15);
  });

  it('ohne Teilmenge: Schrift unverändert eingebettet', () => {
    const pdf = parsePdf(write([allCommandsPage()], { subsetFont: false }));
    expect(Buffer.from(streamOf(pdf, 9)).equals(Buffer.from(notoSans()))).toBe(true);
    expect(pdf.objects.get(6)?.dict).toContain('/BaseFont /NotoSans-Regular ');
  });

  it('mit Deflate: entpackte Ströme = unkomprimierte Ausgabe', () => {
    const plain = parsePdf(write([allCommandsPage(), reportPage(1)]));
    const packed = parsePdf(
      write([allCommandsPage(), reportPage(1)], {
        deflate: (d) => new Uint8Array(deflateSync(d, { level: 9 })),
      }),
    );
    expect([...packed.objects.keys()]).toEqual([...plain.objects.keys()]);
    let streams = 0;
    for (const [id, o] of plain.objects) {
      const p = packed.objects.get(id);
      if (o.stream === null) {
        expect(p?.dict).toBe(o.dict);
        continue;
      }
      streams++;
      expect(p?.dict).toContain('/Filter /FlateDecode');
      expect(Buffer.from(streamOf(packed, id)).equals(Buffer.from(o.stream)), `Strom ${id}`).toBe(
        true,
      );
    }
    expect(streams).toBe(4);
    expect(packed.objects.get(1)).toBeDefined();
  });

  it('ohne Text keine Schriftobjekte, Metadaten mit Datum', () => {
    const page: PageDisplayList = {
      pageId: 'p',
      sheetWidth: 21000,
      sheetHeight: 29700,
      items: [item([{ op: 'line', x1: 0, y1: 0, x2: 100, y2: 100, stroke }])],
    };
    const bytes = write([page], {
      bookmarks: [],
      metadata: {
        title: 'T',
        author: '',
        subject: '',
        creator: 'ECAD Studio',
        creationDate: '2026-12-20T21:30:05+01:00',
      },
    });
    const pdf = parsePdf(bytes);
    expect(pdf.objects.size).toBe(5);
    expect(pdf.objects.get(3)?.dict).toContain("/CreationDate (D:20261220213005+01'00')");
    expect(pdf.objects.get(4)?.dict).toContain('/MediaBox [0 0 595.276 841.89] /Resources << >>');
  });

  it('mehrere Seiten und Lesezeichen verketten', () => {
    const pdf = parsePdf(
      write([reportPage(0), reportPage(1), reportPage(2)], {
        bookmarks: [
          { title: '-X1', pageIndex: 0 },
          { title: '-X2', pageIndex: 1 },
          { title: '-W1 Kabel', pageIndex: 2 },
        ],
      }),
    );
    expect(pdf.objects.get(2)?.dict).toContain('/Kids [4 0 R 6 0 R 8 0 R] /Count 3');
    // 3 Seiten → Schrift 10–14, Outlines 15, Einträge 16–18
    expect(pdf.objects.get(15)?.dict).toBe(
      '<< /Type /Outlines /First 16 0 R /Last 18 0 R /Count 3 >>',
    );
    expect(pdf.objects.get(17)?.dict).toContain('/Prev 16 0 R /Next 18 0 R /Dest [6 0 R /Fit]');
  });

  it('Leistung: 50 Berichtsseiten ≤ 1 s', () => {
    const pages = Array.from({ length: 50 }, (_, i) => reportPage(i));
    write(pages); // Aufwärmen
    const t0 = performance.now();
    const r = writePdf(
      pdfInput(pages, { deflate: (d) => new Uint8Array(deflateSync(d, { level: 6 })) }),
    );
    const ms = performance.now() - t0;
    expect(r.ok).toBe(true);
    expect(ms).toBeLessThan(1000);
  });

  it('fehlende Zeichen → .notdef ohne Abbruch', () => {
    const page: PageDisplayList = {
      pageId: 'p',
      sheetWidth: 21000,
      sheetHeight: 29700,
      items: [
        item([
          {
            op: 'text',
            x: 1000,
            y: 1000,
            text: 'A😀',
            height: 350,
            rotation: 0,
            hAlign: 'left',
            vAlign: 'baseline',
            font: 'standard',
            color: '#000000',
            scaleX: 1,
          },
        ]),
      ],
    };
    const content = latin1(streamOf(parsePdf(write([page], { bookmarks: [] })), 5));
    expect(content).toContain('<00240000> Tj');
  });

  describe('Fehler → VALIDATION_FAILED', () => {
    const reason = (r: ReturnType<typeof writePdf>): unknown =>
      r.ok ? 'ok' : r.error.params?.['reason'];
    it('Schrift unlesbar', () => {
      const r = writePdf(pdfInput([allCommandsPage()], { font: { bytes: new Uint8Array(100) } }));
      expect(reason(r)).toBe('fontUnreadable');
      if (!r.ok) expect(r.error.code).toBe('VALIDATION_FAILED');
    });
    it('keine Seiten', () => {
      expect(reason(writePdf(pdfInput([])))).toBe('noPages');
    });
    it('Lesezeichen außerhalb', () => {
      expect(
        reason(
          writePdf(pdfInput([allCommandsPage()], { bookmarks: [{ title: 'x', pageIndex: 1 }] })),
        ),
      ).toBe('outOfRange');
    });
    it('ungültiges Datum', () => {
      expect(
        reason(
          writePdf(
            pdfInput([allCommandsPage()], {
              metadata: {
                title: '',
                author: '',
                subject: '',
                creator: '',
                creationDate: 'gestern',
              },
            }),
          ),
        ),
      ).toBe('invalidDate');
    });
    it('Nicht-Ganzzahl in Koordinate', () => {
      const page = {
        pageId: 'p',
        sheetWidth: 100,
        sheetHeight: 100,
        items: [item([{ op: 'line', x1: 0.5, y1: 0, x2: 1, y2: 1, stroke }])],
      };
      expect(reason(writePdf(pdfInput([page])))).toBe('notInteger');
    });
  });
});

describe('Hilfsfunktionen', () => {
  it('fmt: höchstens 3 Nachkommastellen, keine -0', () => {
    expect(fmt(1)).toBe('1');
    expect(fmt(1190.5511811)).toBe('1190.551');
    expect(fmt(841.8897637)).toBe('841.89');
    expect(fmt(-0.0001)).toBe('0');
    expect(fmt(-0)).toBe('0');
    expect(fmt(0.1 + 0.2)).toBe('0.3');
  });
  it('pdfDate', () => {
    expect(pdfDate('2026-12-20')).toBe('D:20261220000000');
    expect(pdfDate('2026-12-20T08:05:01Z')).toBe('D:20261220080501Z');
    expect(pdfDate('2026-12-20T08:05:01.123-05:30')).toBe("D:20261220080501-05'30'");
    expect(pdfDate('2026-13-01')).toBeNull();
    expect(pdfDate('20.12.2026')).toBeNull();
  });
  it('subsetTag: 6 Großbuchstaben, abhängig von der Glyphenmenge', () => {
    expect(subsetTag([0, 1, 2])).toMatch(/^[A-Z]{6}$/);
    expect(subsetTag([0, 1, 2])).not.toBe(subsetTag([0, 1, 3]));
  });
});
