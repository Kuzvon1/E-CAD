import { describe, expect, it } from 'vitest';
import {
  computeCabinetLayout,
  createDocumentState,
  placeDevices,
  removeParts,
  setCabinetSettings,
} from '@ecad/core';
import { buildGoldenCabinet } from '@ecad/core/test-support';
import {
  DefaultCabinetSettings,
  type CabinetWiringModel,
  type DocumentState,
} from '@ecad/core/contracts';
import { cabinetDraftOf, cabinetSettingsOfDraft } from '../dialogs/cabinetSettingsLogic';
import {
  cabinetRows,
  dropTarget,
  formatMm,
  issueParams,
  linearFromDrag,
  parseMm,
  previewDrop,
  planPartsDrag,
  ductFill,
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

  it('mehrere Teile und Schienen: neutrale Vorschau ohne Befunde (Review M8 W2)', () => {
    const refs = [
      { type: 'placement' as const, id: id(ids.placements['A2']) },
      { type: 'placement' as const, id: id(ids.placements['A3']) },
    ];
    const group = id(
      planPartsDrag(state, layout, plate, refs, { x: 10_000, y: 500 }, 0) ?? undefined,
    );
    expect(group.preview.checked).toBe(false);
    expect(group.preview.boxes).toHaveLength(2);
    // auf der Schiene nur längs
    expect(group.preview.boxes[0]?.minY).toBe(boxOf('A2').minY);
    const rail = [{ type: 'rail' as const, id: id(ids.rails['TS1']) }];
    const moved = id(
      planPartsDrag(state, layout, plate, rail, { x: 0, y: 20_000 }, 0) ?? undefined,
    );
    expect(moved.preview).toMatchObject({ checked: false, issues: [] });
    expect(planPartsDrag(state, layout, plate, rail, { x: 0, y: 0 }, 0)?.command).toBeNull();
  });

  it('Vorschau = Ergebnis nach dem Ablegen, auch beim Schienenwechsel (Review M8 W2)', () => {
    const refs = [{ type: 'placement' as const, id: id(ids.placements['K1']) }];
    const plan = id(planPartsDrag(state, layout, plate, refs, { x: 0, y: 20_000 }, 0) ?? undefined);
    expect(plan.preview.checked).toBe(true);
    expect(plan.preview.issues.map((i) => i.code)).toContain('overlap');

    const prepared = id(plan.command ?? undefined).prepare({ state, generateId: () => 'new' });
    if (!prepared.ok) throw new Error(prepared.error.code);
    const changes = prepared.value.changes.flatMap((c) =>
      c.kind === 'cabinetPlacement' && c.after !== null ? [c.after] : [],
    );
    const after = createDocumentState({
      ...snapshot,
      cabinetPlacements: snapshot.cabinetPlacements.map(
        (p) => changes.find((c) => c.id === p.id) ?? p,
      ),
    });
    if (!after.ok) throw new Error(after.error.code);
    const result = computeCabinetLayout(after.value);
    const device = deviceOf('K1');
    expect(plan.preview.boxes).toEqual([result.itemByDevice.get(device)?.box]);
    expect(result.itemByDevice.get(device)?.railId).toBe(ids.rails['TS3']);
    const codes = (issues: typeof result.issues) =>
      issues
        .filter((i) => i.deviceIds.includes(device))
        .map((i) => `${i.code}|${i.deviceIds.join()}`)
        .sort();
    expect(codes(plan.preview.issues)).toEqual(codes(result.issues));
  });
});

describe('Füllgrad im Fenster (Review M8 W4)', () => {
  const duct = id(ids.ducts['KK3']);
  const fill = (unknownDiameterCount: number) => ({
    ductId: duct,
    wireCount: 3,
    unknownDiameterCount,
    maxArea: 0,
    fillPermille: 15,
    limitPercent: 40,
    exceeded: false,
  });
  const model = (unknown: number, statuses: readonly string[]) =>
    ({
      revision: 0,
      cabinets: new Map([
        [
          ids.cabinet,
          { wires: statuses.map((lengthStatus) => ({ lengthStatus })), ducts: [fill(unknown)] },
        ],
      ]),
    }) as unknown as CabinetWiringModel;

  it('ist vollständig nur ohne fehlende Leitungen', () => {
    const full = ductFill(state, model(0, ['estimated']), ids.cabinet, [duct], 'de');
    expect(full.rows[0]).toMatchObject({ name: 'KK3', percent: '1,5', atLeast: false });
    expect(full.unroutedCount).toBe(0);
  });

  it('nennt Leitungen ohne Durchmesser und ohne Weg als Untergrenze', () => {
    const unknown = ductFill(state, model(2, []), ids.cabinet, [duct], 'en');
    expect(unknown.rows[0]).toMatchObject({
      percent: '1.5',
      atLeast: true,
      unknownDiameterCount: 2,
    });
    const unrouted = ductFill(
      state,
      model(0, ['notPlaced', 'estimated', 'notPlaced']),
      ids.cabinet,
      [duct],
      'de',
    );
    expect(unrouted.unroutedCount).toBe(2);
    expect(unrouted.rows[0]?.atLeast).toBe(true);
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

describe('Grenzen der Einstellungen wie im Modell (Review M8 N4)', () => {
  const draft = cabinetDraftOf(DefaultCabinetSettings, 'de');
  const accepted = (patch: Partial<typeof draft>) => {
    const settings = cabinetSettingsOfDraft({ ...draft, ...patch });
    if (settings === null) return false;
    return setCabinetSettings(settings).prepare({ state, generateId: () => 'x' }).ok;
  };

  it('nimmt Werte an, die das Modell annimmt', () => {
    expect(accepted({ lengthEndAllowance: '10000' })).toBe(true);
    expect(accepted({ fallbackWidth: '0,01' })).toBe(true);
  });

  it('weist ab, was das Modell abweist', () => {
    expect(accepted({ lengthEndAllowance: '10000,01' })).toBe(false);
    expect(accepted({ fallbackWidth: '0' })).toBe(false);
    expect(cabinetSettingsOfDraft({ ...draft, ductMaxFillPercent: '2,5' })).toBeNull();
  });
});
