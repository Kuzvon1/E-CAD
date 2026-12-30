import { describe, expect, it } from 'vitest';
import { defaultTitleBlockDefinition, templateDraftOperations as ops } from '@ecad/core';
import type { TitleBlockDefinition } from '@ecad/core/contracts';
import { describeError } from '../errors';
import { createRendererI18n } from '../i18n';
import {
  dragBox,
  formatMm,
  handlesOf,
  hitTest,
  parseMm,
  refsInside,
  snapInDraft,
  sourceLabel,
  type DrawOptions,
} from './model';
import { resizeByHandle } from './TemplateCanvas';

const options: DrawOptions = { fieldText: () => 'Antrieb', translate: (key) => key };
const empty: TitleBlockDefinition = {
  ...defaultTitleBlockDefinition,
  titleBlock: { width: 10_000, height: 3_000, graphics: [], fields: [] },
};

describe('Schriftfeld-Editor: Lage und Treffer', () => {
  const draft = ops.addField(
    ops.addGraphic(
      ops.addGraphic(empty, {
        kind: 'rectangle',
        origin: { x: 0, y: 0 },
        width: 10_000,
        height: 3_000,
        lineWidth: 25,
        fill: null,
      }),
      {
        kind: 'line',
        start: { x: 0, y: 1_000 },
        end: { x: 10_000, y: 1_000 },
        width: 25,
        lineType: 'solid',
      },
    ),
    {
      source: 'page.title',
      position: { x: 500, y: 2_000 },
      height: 250,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
      maxWidth: null,
    },
  );

  it('trifft Felder vor Linien, ungefüllte Rechtecke nur am Rand', () => {
    expect(hitTest(draft, { x: 600, y: 1_900 }, 50, options)).toEqual({
      type: 'field',
      key: 'field1',
    });
    expect(hitTest(draft, { x: 5_000, y: 1_020 }, 50, options)).toEqual({
      type: 'graphic',
      index: 1,
    });
    expect(hitTest(draft, { x: 5_000, y: 2_500 }, 50, options)).toBeUndefined();
    expect(hitTest(draft, { x: 10, y: 2_500 }, 50, options)).toEqual({ type: 'graphic', index: 0 });
    expect(refsInside(draft, { minX: -10, minY: 900, maxX: 11_000, maxY: 2_100 }, options)).toEqual(
      [
        { type: 'graphic', index: 1 },
        { type: 'field', key: 'field1' },
      ],
    );
  });

  it('fängt Ecken vor dem Raster', () => {
    expect(snapInDraft(draft, { x: 9_960, y: 1_030 }, 100, 80)).toEqual({ x: 10_000, y: 1_000 });
    expect(snapInDraft(draft, { x: 540, y: 560 }, 100, 80)).toEqual({ x: 500, y: 600 });
  });

  it('ändert Größe über Griffe: Linienende, Feldbreite, Grundlinie bleibt', () => {
    const line = resizeByHandle(
      draft,
      { type: 'graphic', index: 1 },
      'end',
      { x: 8_000, y: 1_000 },
      options,
    );
    expect(line.titleBlock.graphics[1]).toMatchObject({ end: { x: 8_000, y: 1_000 } });
    const field = { type: 'field', key: 'field1' } as const;
    expect(handlesOf(draft, field, options).map((h) => h.id)).toEqual(['w', 'e']);
    const wider = resizeByHandle(draft, field, 'e', { x: 6_500, y: 0 }, options);
    expect(wider.titleBlock.fields[0]).toMatchObject({
      position: { x: 500, y: 2_000 },
    });
    expect(wider.titleBlock.fields[0]?.maxWidth).toBeGreaterThan(5_900);
  });

  it('Bilder behalten das Seitenverhältnis, die Gegenseite bleibt stehen', () => {
    const box = { minX: 0, minY: 0, maxX: 2_000, maxY: 1_000 };
    expect(dragBox(box, 'nw', { x: -2_000, y: 300 }, 2)).toEqual({
      minX: -2_000,
      minY: -1_000,
      maxX: 2_000,
      maxY: 1_000,
    });
    expect(dragBox(box, 's', { x: 0, y: 2_000 }, 2)).toMatchObject({ maxX: 4_000, maxY: 2_000 });
    expect(dragBox(box, 'e', { x: -500, y: 0 })).toMatchObject({ minX: 0, maxX: 100 });
  });
});

describe('Schriftfeld-Editor: Zahlen und Namen', () => {
  it('liest und schreibt mm mit Komma und Punkt', () => {
    expect(parseMm('12,5')).toBe(1_250);
    expect(parseMm(' -3.25 ')).toBe(-325);
    expect(parseMm('1e3')).toBeNull();
    expect(parseMm('')).toBeNull();
    expect(formatMm(1_250, 'de')).toBe('12,5');
    expect(formatMm(1_250, 'en')).toBe('12.5');
  });

  it('nennt jede Feldquelle auf Deutsch', () => {
    const i18n = createRendererI18n('de');
    const t = (key: string, params?: Record<string, string | number | boolean>) =>
      i18n.t(key, params ?? {});
    expect(sourceLabel('page.title', t)).toBe('Seitentitel');
    expect(sourceLabel('project.revision.1.date', t)).toBe(
      'Änderungsliste des Projekts, Zeile 1: Datum',
    );
    expect(sourceLabel('page.field.Zeichner', t)).toBe('Seitenwert: Zeichner');
    expect(sourceLabel('page.field.drawnBy', t)).toBe('Seitenwert: Bearbeiter');
    expect(sourceLabel('project.property.customer', t)).toBe('Projekteigenschaft: Kunde');
    expect(sourceLabel('project.property.company', t)).toBe('Projekteigenschaft: Firma');
  });

  it('die Ablehnung einer unpassenden Vorlage nennt Blatt und Grund', () => {
    const i18n = createRendererI18n('de');
    const text = describeError(
      (key, params) => i18n.t(key, params ?? {}),
      (key) => i18n.exists(key),
      {
        code: 'VALIDATION_FAILED',
        messageKey: 'errors.VALIDATION_FAILED',
        params: {
          reason: 'templateDoesNotFit',
          format: 'A4',
          orientation: 'portrait',
          fit: 'reportArea',
        },
      } as never,
    );
    expect(text).toContain('A4 Hochformat: Für Berichte bleibt kein Platz.');
  });
});
