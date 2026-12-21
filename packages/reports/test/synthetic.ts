import type {
  CablePlanModel,
  CablePlanRow,
  ConnectionListModel,
  ConnectionListRow,
  ReportTarget,
  TerminalPlanModel,
  TerminalPlanRow,
  TerminalPlanStrip,
} from '@ecad/core';

/**
 * Synthetische Berichtsmodelle für Phase a (ohne core-Modellbildung). Die Förderband-Modelle bilden die
 * handgeschriebenen Golden-Tabellen (core/test/fixtures/m5) nach, um die Formatierungsregeln zu prüfen.
 */

export function target(
  text: string,
  cable: string | null = null,
  core: string | null = null,
  connectionNumber = '',
): ReportTarget {
  return { text, cable, core, connectionNumber, pathReference: '' };
}

let idCounter = 0;
const nextId = (): string => `id-${String(++idCounter).padStart(4, '0')}`;

export function terminal(
  position: number,
  name: string,
  options: Partial<
    Pick<
      TerminalPlanRow,
      'level' | 'typeName' | 'external' | 'internal' | 'bridge' | 'pathReference' | 'label' | 'kind'
    >
  > = {},
): TerminalPlanRow {
  return {
    position,
    entryId: nextId(),
    kind: options.kind ?? 'terminal',
    name,
    level: options.level === undefined ? 1 : options.level,
    typeName: options.typeName ?? '',
    accessory: null,
    label: options.label ?? '',
    external: options.external ?? [],
    internal: options.internal ?? [],
    bridge: options.bridge ?? null,
    pathReference: options.pathReference ?? '',
  };
}

export function accessory(
  position: number,
  kind: NonNullable<TerminalPlanRow['accessory']>,
  label = '',
): TerminalPlanRow {
  return {
    position,
    entryId: nextId(),
    kind: 'accessory',
    name: '',
    level: null,
    typeName: '',
    accessory: kind,
    label,
    external: [],
    internal: [],
    bridge: null,
    pathReference: '',
  };
}

function strip(
  designation: string,
  kind: TerminalPlanStrip['kind'],
  description: string,
  rows: TerminalPlanRow[],
  warnings: TerminalPlanStrip['warnings'] = [],
): TerminalPlanStrip {
  return { stripId: nextId(), deviceId: nextId(), kind, designation, description, rows, warnings };
}

const DK25 = 'Durchgangsklemme 2,5 mm²';

/** Förderband: `-X10` (Steckverbinder) und `-X3` (Doppelstock, Brücke, Zubehör, Reserve). */
export function foerderbandTerminalPlan(): TerminalPlanModel {
  return {
    kind: 'terminalPlan',
    strips: [
      strip('=A1+M1-X10', 'connector', 'Sensor -B1', [
        terminal(1, '1', {
          kind: 'pin',
          external: [target('+S1-X3:5.1', '+S1-W3', 'BN')],
          internal: [target('-B1:1')],
          pathReference: '+S1/2.4',
        }),
        terminal(2, '2', { kind: 'pin' }),
        terminal(3, '3', {
          kind: 'pin',
          external: [target('+S1-X3:5.2', '+S1-W3', 'BU')],
          internal: [target('-B1:3')],
          pathReference: '+S1/2.4',
        }),
        terminal(4, '4', {
          kind: 'pin',
          external: [target('+S1-X3:6', '+S1-W3', 'BK')],
          internal: [target('-B1:4')],
          pathReference: '+S1/2.5',
        }),
      ]),
      strip('=A1+S1-X3', 'terminalStrip', 'Steuerung 24 V', [
        accessory(1, 'endBracket'),
        terminal(2, '1', {
          typeName: DK25,
          external: [target('+B1-S1:21', '-W2', '1')],
          internal: [target('24V')],
          bridge: 'B1',
          pathReference: '/2.1',
        }),
        terminal(3, '2', {
          typeName: DK25,
          external: [target('+B1-S1:22', '-W2', '2')],
          internal: [target('-K1:13')],
          pathReference: '/2.1',
        }),
        terminal(4, '3', {
          typeName: DK25,
          external: [target('+B1-S2:14', '-W2', '3')],
          internal: [target('-F2:95'), target('-K1:14')],
          pathReference: '/2.1',
        }),
        terminal(5, '4', { typeName: DK25 }),
        accessory(6, 'partitionPlate'),
        terminal(7, '5', {
          typeName: 'Doppelstockklemme 2,5 mm²',
          external: [target('+M1-X10:1', '-W3', 'BN')],
          bridge: 'B1',
          pathReference: '/2.4',
        }),
        terminal(7, '5', {
          level: 2,
          typeName: 'Doppelstockklemme 2,5 mm²',
          external: [target('+M1-X10:3', '-W3', 'BU')],
          internal: [target('0V')],
          pathReference: '/2.4',
        }),
        terminal(8, '6', {
          typeName: DK25,
          external: [target('+M1-X10:4', '-W3', 'BK')],
          internal: [target('-P1:X1')],
          pathReference: '/2.5',
        }),
        accessory(9, 'endPlate'),
        accessory(10, 'endBracket'),
      ]),
    ],
  };
}

function core(
  position: number,
  designation: string,
  crossSection: number | null,
  sideA: ReportTarget[],
  sideB: ReportTarget[],
  role: CablePlanRow['role'] = 'conductor',
): CablePlanRow {
  return {
    position,
    coreId: nextId(),
    designation,
    color: null,
    crossSection,
    role,
    sideA,
    sideB,
    reserve: sideA.length === 0 && sideB.length === 0,
  };
}

/** Förderband: vollständiger Kabelplan (-W1, -W2 mit Reserve/Schirm/Warnung, -W3). */
export function foerderbandCablePlan(): CablePlanModel {
  const cable = (
    designation: string,
    typeName: string,
    rows: CablePlanRow[],
    warnings: CablePlanModel['cables'][number]['warnings'] = [],
  ): CablePlanModel['cables'][number] => ({
    cableId: nextId(),
    deviceId: nextId(),
    designation,
    description: '',
    typeName,
    length: null,
    locationA: '+S1',
    locationB: '',
    rows,
    warnings,
  });
  const a = (t: string): ReportTarget[] => [target(t)];
  return {
    kind: 'cablePlan',
    cables: [
      cable('=A1+S1-W1', 'Motorleitung 4G1,5', [
        core(1, '1', 1500, a('-X2:1'), a('+M1-M1:U1')),
        core(2, '2', 1500, a('-X2:2'), a('+M1-M1:V1')),
        core(3, '3', 1500, a('-X2:3'), a('+M1-M1:W1')),
        core(4, 'GNYE', 1500, a('-X2:PE'), a('+M1-M1:PE'), 'protectiveEarth'),
      ]),
      cable(
        '=A1+S1-W2',
        'Steuerleitung 4x0,75 geschirmt',
        [
          core(1, '1', 750, a('-X3:1'), a('+B1-S1:21')),
          core(2, '2', 750, a('-X3:2'), a('+B1-S1:22')),
          core(3, '3', 750, a('-X3:3'), a('+B1-S2:14')),
          core(4, '4', 750, [], []),
          core(5, 'SH', null, [], [], 'shield'),
        ],
        [{ messageKey: 'warnings.shieldNotConnected', params: {} }],
      ),
      cable('=A1+S1-W3', 'Sensorleitung 3x0,34', [
        core(1, 'BN', 340, a('-X3:5.1'), a('+M1-X10:1')),
        core(2, 'BU', 340, a('-X3:5.2'), a('+M1-X10:3')),
        core(3, 'BK', 340, a('-X3:6'), a('+M1-X10:4')),
      ]),
    ],
  };
}

/** Synthetischer Klemmenplan für das Seitenlayout: lange Leiste (mehrere Seiten), Warnungen, Umlaute. */
export function layoutTerminalPlan(): TerminalPlanModel {
  const long: TerminalPlanRow[] = [accessory(1, 'endBracket')];
  for (let i = 1; i <= 45; i++) {
    long.push(
      terminal(i + 1, String(i), {
        typeName: i % 10 === 0 ? 'Schutzleiterklemme 2,5 mm²' : DK25,
        external: i % 3 === 0 ? [target(`+M1-M${i}:U1`, '-W1', String(i))] : [],
        internal: [target(`-K${i}:13`), target(`-K${i}:14`)],
        bridge: i <= 4 ? 'B1' : null,
        pathReference: `/${Math.ceil(i / 10)}.${(i % 10) + 1}`,
        label:
          i === 7
            ? 'Sehr lange Bemerkung für Prüfzwecke: Größenänderung, Übergröße, Wärmeschutz – darf nie abgeschnitten werden'
            : i === 8
              ? 'Kühlung Öl/Luft, ±5 %, 20 °C, Ω'
              : '',
      }),
    );
  }
  long.push(accessory(47, 'endPlate'), accessory(48, 'endBracket'));
  return {
    kind: 'terminalPlan',
    strips: [
      strip('=A1+S1-X1', 'terminalStrip', 'Einspeisung Hauptschütz äöü ß', long, [
        { messageKey: 'warnings.duplicateDesignation', params: { designation: '-X1' } },
        { messageKey: 'warnings.gibtEsNicht', params: { b: 2, a: 'x' } },
      ]),
      strip('=A1+S1-X2', 'terminalStrip', '', [
        terminal(1, 'PE', { typeName: 'Schutzleiterklemme 4 mm²', internal: [target('PE')] }),
      ]),
      strip(
        '=A1+S1-X9',
        'terminalStrip',
        'Leer',
        [],
        [{ messageKey: 'warnings.emptyStrip', params: {} }],
      ),
    ],
  };
}

/** Verbindungsliste mit `count` Verbindungen und einer Warnung. */
export function syntheticConnectionList(count: number): ConnectionListModel {
  const rows: ConnectionListRow[] = [];
  for (let i = 1; i <= count; i++) {
    rows.push({
      position: i,
      kind: i % 17 === 0 ? 'bridge' : 'wire',
      from: `-K${i}:13`,
      to: i % 5 === 0 ? `+M1-X${i}:1` : `-X1:${i}`,
      fromPath: `/${Math.ceil(i / 10)}.${(i % 10) + 1}`,
      toPath: `/${Math.ceil(i / 8)}.${(i % 8) + 1}`,
      number: i % 4 === 0 ? '' : `${1000 + i}`,
      color: i % 2 === 0 ? 'BU' : 'GNYE',
      crossSection: i % 3 === 0 ? 2500 : 750,
      cable: i % 5 === 0 ? '-W3' : null,
      core: i % 5 === 0 ? 'BN' : null,
    });
  }
  return {
    kind: 'connectionList',
    rows,
    warnings: [{ messageKey: 'warnings.openEnd', params: { connection: '-K1:13 → ?' } }],
  };
}
