import { describe, expect, it } from 'vitest';
import {
  computeCabinetLayout,
  createDocumentState,
  placeDevices,
  removeParts,
  setCabinetSettings,
} from '@ecad/core';
import { buildGoldenCabinet } from '@ecad/core/test-support';
import { DefaultCabinetSettings, type DocumentState } from '@ecad/core/contracts';
import { cabinetDraftOf, cabinetSettingsOfDraft } from '../dialogs/cabinetSettingsLogic';
import {
  cabinetRows,
  dropTarget,
  formatMm,
  issueParams,
  linearFromDrag,
  parseMm,
  previewDrop,
  previewShift,
  worstSeverity,
} from './cabinetLogic';

const { snapshot, ids } = buildGoldenCabinet();

function goldenState(): DocumentState {
  const result = createDocumentState(snapshot);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

const state = goldenState();
const layout = computeCabinetLayout(state);
const plate = ids.surfaces.plate;
const id = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('missing');
  return value;
};
const deviceOf = (code: string) => id(ids.devices[code]);
const boxOf = (code: string) =>
  id(layout.items.find((i) => i.placementId === ids.placements[code])).box;
const centerOf = (code: string) => {
  const box = boxOf(code);
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
};

describe('Maße als Text', () => {
  it('liest Komma und Punkt, weist anderes ab', () => {
    expect(parseMm(' 12,5 ')).toBe(1_250);
    expect(parseMm('-3.25')).toBe(-325);
    expect(parseMm('')).toBeNull();
    expect(parseMm('1e3')).toBeNull();
    expect(parseMm('12 mm')).toBeNull();
  });
  it('schreibt je Sprache', () => {
    expect(formatMm(1_250, 'de')).toBe('12,5');
    expect(formatMm(1_250, 'en')).toBe('12.5');
  });
});

describe('Ablageziel beim Ziehen', () => {
  const rail = id(ids.rails['TS2']);

  it('rastet auf der Schiene an der Nachbarkante ein', () => {
    // -K1 liegt bei 128 mm, Ende -F1 = 118 mm: 1,5 mm daneben rastet ein.
    const center = { ...centerOf('K1'), x: centerOf('K1').x - 1_000 + 150 };
    expect(dropTarget(state, layout, plate, deviceOf('K1'), center, 300)).toEqual({
      type: 'rail',
      railId: rail,
      offset: 11_800,
      axisOffset: 0,
    });
  });

  it('ohne Fang gilt das Raster 1 mm', () => {
    const center = { ...centerOf('K1'), x: centerOf('K1').x - 1_040 };
    const target = dropTarget(state, layout, plate, deviceOf('K1'), center, 0);
    expect(target).toMatchObject({ type: 'rail', offset: 11_800 });
  });

  it('fern jeder Schiene wird auf der Fläche abgelegt', () => {
    const target = dropTarget(state, layout, plate, deviceOf('K1'), { x: 30_000, y: 23_000 }, 0);
    expect(target).toMatchObject({ type: 'surface', surfaceId: plate, rotation: 0 });
  });

  it('Vorschau meldet die Überlappung', () => {
    const target = dropTarget(
      state,
      layout,
      plate,
      deviceOf('K1'),
      { x: centerOf('F1').x + 300, y: centerOf('F1').y },
      0,
    );
    const preview = previewDrop(state, deviceOf('K1'), target);
    expect(preview.boxes).toHaveLength(1);
    expect(preview.issues.map((i) => i.code)).toContain('overlap');
    expect(worstSeverity(preview.issues)).toBe('error');
  });

  it('senkrechte Schiene: Abstand läuft nach unten, gefangen wird am Schienenanfang', () => {
    const tr2 = id(snapshot.cabinetRails.find((r) => r.id === rail));
    const vertical = createDocumentState({
      ...snapshot,
      cabinetRails: snapshot.cabinetRails.map((r) =>
        r === tr2
          ? { ...r, orientation: 'vertical' as const, position: { x: 44_000, y: 1_000 } }
          : r,
      ),
      cabinetPlacements: snapshot.cabinetPlacements.filter(
        (p) => p.mount.type !== 'rail' || p.mount.railId !== rail,
      ),
    });
    if (!vertical.ok) throw new Error(vertical.error.code);
    // -K1 ist 45 × 78 mm, um 90° gedreht also 45 mm längs der Schiene (Achse x = 457,5 mm).
    const target = dropTarget(
      vertical.value,
      computeCabinetLayout(vertical.value),
      plate,
      deviceOf('K1'),
      { x: 45_750, y: 1_000 + 2_250 + 150 },
      300,
    );
    expect(target).toEqual({ type: 'rail', railId: rail, offset: 0, axisOffset: 0 });
  });

  it('gemeinsames Verschieben zählt die Gruppe nicht gegen sich selbst', () => {
    const preview = previewShift(state, [id(ids.placements['A2']), id(ids.placements['A3'])], {
      x: 10_000,
      y: 0,
    });
    expect(preview.boxes).toHaveLength(2);
    expect(preview.issues.filter((i) => i.code === 'overlap')).toEqual([]);
  });
});

describe('Meldungen und Baum', () => {
  it('Zahlen der Meldungen tragen das Dezimalzeichen der Sprache', () => {
    const moved = state.cabinetPlacements.get(id(ids.placements['K2']));
    expect(moved).toBeDefined();
    const preview = previewDrop(state, deviceOf('K2'), {
      type: 'rail',
      railId: id(ids.rails['TS2']),
      offset: 40_050,
    });
    const issue = id(preview.issues.find((i) => i.code === 'beyondRail'));
    expect(issueParams(state, issue, 'de')['number']).toBe('25,5');
    expect(issueParams(state, issue, 'de')['devices']).toContain('-K2');
  });

  it('führt nicht montierte Betriebsmittel in eigener Gruppe und nimmt sie zurück', () => {
    const excluded = placeDevices([deviceOf('K2')], { type: 'notMounted' });
    const prepared = excluded.prepare({ state, generateId: () => 'new' });
    expect(prepared.ok).toBe(true);
    const placement = id(state.getPlacementByDevice(deviceOf('K2')));
    const after = createDocumentState({
      ...snapshot,
      cabinetPlacements: snapshot.cabinetPlacements.map((p) =>
        p.id === placement.id ? { ...p, mount: { type: 'notMounted' as const } } : p,
      ),
    });
    if (!after.ok) throw new Error(after.error.code);
    const rows = cabinetRows(after.value);
    const group = rows.findIndex((r) => r.type === 'group' && r.id === 'notMounted');
    expect(group).toBeGreaterThan(0);
    expect(rows[group + 1]).toMatchObject({ type: 'notMounted', placementId: placement.id });
    const back = removeParts([{ type: 'placement', id: placement.id }]).prepare({
      state: after.value,
      generateId: () => 'new',
    });
    expect(back.ok).toBe(true);
  });

  it('Aufziehen: längere Richtung zählt, Start liegt auf der Achse', () => {
    expect(linearFromDrag({ x: 5_010, y: 10_000 }, { x: 1_000, y: 10_200 }, 3_500)).toEqual({
      orientation: 'horizontal',
      position: { x: 1_000, y: 8_300 },
      length: 4_000,
    });
    expect(linearFromDrag({ x: 2_000, y: 0 }, { x: 2_100, y: 30_000 }, 4_000)).toMatchObject({
      orientation: 'vertical',
      position: { x: 0, y: 0 },
      length: 30_000,
    });
  });
});

describe('Projekteinstellungen „Schaltschrank“', () => {
  it('Entwurf und zurück ergibt dieselben Werte', () => {
    for (const language of ['de', 'en']) {
      expect(cabinetSettingsOfDraft(cabinetDraftOf(DefaultCabinetSettings, language))).toEqual(
        DefaultCabinetSettings,
      );
    }
    const command = setCabinetSettings(DefaultCabinetSettings);
    expect(command.prepare({ state, generateId: () => 'x' }).ok).toBe(true);
  });

  it('weist ungültige Zahlen und doppelte Querschnitte ab', () => {
    const draft = cabinetDraftOf(DefaultCabinetSettings, 'de');
    expect(cabinetSettingsOfDraft({ ...draft, ductMaxFillPercent: '101' })).toBeNull();
    expect(cabinetSettingsOfDraft({ ...draft, fallbackWidth: 'x' })).toBeNull();
    expect(
      cabinetSettingsOfDraft({
        ...draft,
        wireDiameters: [
          { crossSection: '1,5', diameter: '3' },
          { crossSection: '1.5', diameter: '4' },
        ],
      }),
    ).toBeNull();
  });
});
