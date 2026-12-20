import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, PageObject, ReportWarning } from '@ecad/core';
import { buildGoldenTerminalCable } from '@ecad/core/test-support';
import {
  buildCablePlan,
  buildConnectionList,
  buildTerminalPlan,
  formatReportTable,
  reportTableToCsv,
} from '../src/index';
import { foerderbandContext } from './foerderband';

/**
 * Varianten des Beispielprojekts: fehlerhafte/unvollständige Daten erzeugen sichtbare Warnzeilen
 * (nie stille Lücken), Filter, englische Ausgabe.
 */
const de = { language: 'de', decimalSeparator: ',' } as const;
const golden = buildGoldenTerminalCable();
const base = golden.snapshot;

const wireAt = (n: number): string => {
  const id = golden.ids.wires[n - 1];
  if (id === undefined) throw new Error(`Leitung ${String(n)}`);
  return id;
};

function mapObjects(
  snapshot: DocumentSnapshot,
  f: (o: PageObject) => PageObject,
): DocumentSnapshot {
  return { ...snapshot, pageObjects: snapshot.pageObjects.map(f) };
}

const keys = (warnings: readonly ReportWarning[]): string[] => warnings.map((w) => w.messageKey);

describe('Warnzeilen aus fehlerhaften Daten', () => {
  it('Ader mit mehreren Verbindungen und abweichender Querschnitt (Kabelplan)', () => {
    // Leitung 28 (-S1:22 – -S2:13) zusätzlich über -W2 1; Leitung 22 mit eigenem Querschnitt 2,5 über -W1 1 (1,5).
    const w2core1 = base.pageObjects.find((o) => o.id === wireAt(27));
    const coreId = w2core1?.kind === 'wire' ? w2core1.cableCoreId : undefined;
    expect(coreId).toBeDefined();
    const snapshot = mapObjects(base, (o) => {
      if (o.kind !== 'wire') return o;
      if (o.id === wireAt(28) && coreId !== undefined) return { ...o, cableCoreId: coreId };
      if (o.id === wireAt(22))
        return { ...o, attributes: { ...o.attributes, crossSection: 2_500 } };
      return o;
    });
    const model = buildCablePlan(foerderbandContext(snapshot));
    const [w1, w2] = model.cables;
    expect(keys(w1?.warnings ?? [])).toEqual(['warnings.crossSectionMismatch']);
    expect(w1?.warnings[0]?.params).toEqual({ connection: '+M1-M1:U1 – -X2:1', core: '1' });
    expect(keys(w2?.warnings ?? [])).toEqual([
      'warnings.coreUsedTwice',
      'warnings.shieldNotConnected',
    ]);
    const row1 = w2?.rows[0];
    expect(row1?.sideA.map((t) => t.text)).toEqual(['-X3:1', '+B1-S1:22']);
    expect(row1?.sideB.map((t) => t.text)).toEqual(['+B1-S1:21', '+B1-S2:13']);
    const csv = reportTableToCsv(formatReportTable(model, de));
    expect(csv.rows.filter((r) => r[2] === '').map((r) => r[1])).toEqual([
      'Querschnitt der Leitung +M1-M1:U1 – -X2:1 weicht von Ader 1 ab',
      'Ader 1 trägt mehrere Verbindungen',
      'Schirm nicht aufgelegt',
    ]);
  });

  it('Klemme ohne Klemmentyp (Klemmenplan)', () => {
    const x2 = golden.ids.strips['X2'];
    const snapshot: DocumentSnapshot = {
      ...base,
      stripEntries: base.stripEntries.map((e) =>
        e.stripId === x2 && e.kind === 'terminal' && e.name === '4'
          ? { ...e, terminalTypeId: null }
          : e,
      ),
    };
    const model = buildTerminalPlan(foerderbandContext(snapshot));
    const strip = model.strips.find((s) => s.stripId === x2);
    expect(strip?.warnings).toEqual([
      { messageKey: 'warnings.missingType', params: { terminal: '4' } },
    ]);
    const csv = reportTableToCsv(formatReportTable(model, de));
    const last = csv.rows.filter((r) => r[0] === '=A1+S1-X2').at(-1);
    expect(last?.slice(0, 3)).toEqual(['=A1+S1-X2', 'Klemme 4 ohne Klemmentyp', '']);
  });

  it('Leiste ohne Einträge und Kabel ohne Adern', () => {
    const x1Device = base.devices.find(
      (d) => d.id === base.terminalStrips.find((s) => s.id === golden.ids.strips['X1'])?.deviceId,
    );
    if (x1Device === undefined) throw new Error('X1');
    const snapshot: DocumentSnapshot = {
      ...base,
      devices: [
        ...base.devices,
        {
          ...x1Device,
          id: 'eeeeeeee-0000-4000-8000-000000000001',
          productCode: 'X99',
          description: '',
        },
        {
          ...x1Device,
          id: 'eeeeeeee-0000-4000-8000-000000000002',
          productCode: 'W99',
          description: '',
        },
      ],
      terminalStrips: [
        ...base.terminalStrips,
        {
          id: 'eeeeeeee-0000-4000-8000-000000000003',
          deviceId: 'eeeeeeee-0000-4000-8000-000000000001',
          kind: 'terminalStrip',
        },
      ],
      cables: [
        ...base.cables,
        {
          id: 'eeeeeeee-0000-4000-8000-000000000004',
          deviceId: 'eeeeeeee-0000-4000-8000-000000000002',
          cableTypeId: null,
          length: null,
        },
      ],
    };
    const ctx = foerderbandContext(snapshot);
    const strip = buildTerminalPlan(ctx).strips.at(-1);
    expect(strip?.designation).toBe('=A1+S1-X99');
    expect(strip?.rows).toEqual([]);
    expect(keys(strip?.warnings ?? [])).toEqual(['warnings.emptyStrip']);
    const cable = buildCablePlan(ctx).cables.at(-1);
    expect(cable?.designation).toBe('=A1+S1-W99');
    expect(keys(cable?.warnings ?? [])).toEqual(['warnings.emptyCable']);
    expect([cable?.locationA, cable?.locationB]).toEqual(['', '']);
  });
});

describe('Filter und Sprache', () => {
  const ctx = foerderbandContext();

  it('Filter nach Device-IDs', () => {
    const x3 = base.terminalStrips.find((s) => s.id === golden.ids.strips['X3']);
    const w3 = base.cables.find((c) => c.id === golden.ids.cables['W3']);
    expect(
      buildTerminalPlan(ctx, { deviceIds: [x3?.deviceId ?? ''] }).strips.map((s) => s.designation),
    ).toEqual(['=A1+S1-X3']);
    expect(
      buildCablePlan(ctx, { deviceIds: [w3?.deviceId ?? ''] }).cables.map((c) => c.designation),
    ).toEqual(['=A1+S1-W3']);
    expect(buildTerminalPlan(ctx, { deviceIds: [] }).strips).toEqual([]);
  });

  it('englisch mit Dezimalpunkt', () => {
    const csv = reportTableToCsv(
      formatReportTable(buildCablePlan(ctx), { language: 'en', decimalSeparator: '.' }),
    );
    expect(csv.header[0]).toBe('Cable');
    expect(csv.rows[0]?.[4]).toBe('1.5');
    expect(csv.rows.find((r) => r[3] === '4')?.[8]).toBe('Spare');
    expect(csv.rows.find((r) => r[3] === 'SH')?.[8]).toBe('Shield (not connected)');
  });

  it('Verbindungsliste ohne Verbindungen → leere Tabelle (Hinweisseite im Layout)', () => {
    const empty = foerderbandContext({
      ...base,
      pageObjects: base.pageObjects.filter((o) => o.kind !== 'wire'),
      terminalBridges: [],
    });
    const model = buildConnectionList(empty);
    expect(model.rows).toEqual([]);
    expect(formatReportTable(model, de).groups).toEqual([]);
  });
});
