/** M15 T4: Druckplan (ADR 0092). */
import { describe, expect, it } from 'vitest';
import { PageFormats, PrintLimits, planPrint, type PrintSheet } from '../src/index';

const sheet = (format: keyof typeof PageFormats, landscape = true): PrintSheet => {
  const { width, height } = PageFormats[format];
  return landscape ? { width: height, height: width } : { width, height };
};

describe('planPrint', () => {
  it('wirkliche Größe: Papier je Format, aufeinanderfolgende zusammengefasst, Reihenfolge bleibt', () => {
    const jobs = planPrint(
      [sheet('A3'), sheet('A3'), sheet('A4', false), sheet('A1'), sheet('A3', false), sheet('A3')],
      { mode: 'actual', paper: 'A4' },
    );
    expect(jobs.map((j) => [j.paper, j.orientation, j.sheets.map((s) => s.index)])).toEqual([
      ['A3', 'landscape', [0, 1]],
      ['A4', 'portrait', [2]],
      ['A1', 'landscape', [3]],
      ['A3', 'portrait', [4]],
      ['A3', 'landscape', [5]],
    ]);
    for (const s of jobs.flatMap((j) => j.sheets)) {
      expect(s).toMatchObject({ factor: 1, offsetX: 0, offsetY: 0 });
    }
  });

  it('250 Blätter in drei Aufträge', () => {
    const jobs = planPrint(
      Array.from({ length: 250 }, () => sheet('A3')),
      {
        mode: 'actual',
        paper: 'A3',
      },
    );
    expect(jobs.map((j) => j.sheets.length)).toEqual([100, 100, PrintLimits.maxSheetsPerJob / 2]);
    expect(jobs.flatMap((j) => j.sheets.map((s) => s.index))).toEqual([...Array(250).keys()]);
  });

  it('A3 auf A4: von Hand gerechneter Faktor, mittig, nie über 1', () => {
    const [job, ...rest] = planPrint([sheet('A3'), sheet('A4'), sheet('A3', false)], {
      mode: 'fit',
      paper: 'A4',
    });
    // A4 quer 297 × 210 mm, 5 mm Rand: 287/420 = 0,68333; 200/297 = 0,67340 → die Höhe entscheidet.
    const factor = 20_000 / 29_700;
    expect(job?.paper).toBe('A4');
    expect(job?.sheets[0]?.factor).toBeCloseTo(factor, 12);
    expect(job?.sheets[0]?.offsetX).toBe(Math.round((29_700 - 42_000 * factor) / 2));
    expect(job?.sheets[0]?.offsetY).toBe(500);
    // A4 auf A4: wegen des Rands verkleinert.
    expect(job?.sheets[1]?.factor).toBeCloseTo(20_000 / 21_000, 12);
    expect(rest.map((j) => [j.paper, j.orientation])).toEqual([['A4', 'portrait']]);
    const [big] = planPrint([sheet('A4')], { mode: 'fit', paper: 'A0' });
    expect(big?.sheets[0]).toEqual({
      index: 0,
      factor: 1,
      offsetX: (118_900 - 29_700) / 2,
      offsetY: (84_100 - 21_000) / 2,
    });
  });

  it('leere Eingabe, leerer Plan', () => {
    expect(planPrint([], { mode: 'actual', paper: 'A4' })).toEqual([]);
  });
});
