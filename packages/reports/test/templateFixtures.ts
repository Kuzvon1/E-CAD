import type { ReportCellValue } from '@ecad/core';
import { formatMoney, formatScaledBig, reportColumns } from '../src/index';
import type { TemplateGroup, TemplateRow, TemplateTable } from '../src/index';

/**
 * Synthetische Stückliste als `TemplateTable` (Phase a ohne Modellbildung): Mengen in 1/1000, Preise in
 * 1/10 000. Zwei Gruppen mit gemischten Währungen, einer Zeile ohne Preis und einer Warnzeile.
 */
interface BomSpec {
  readonly quantity: number;
  readonly unit: 'piece' | 'meter';
  readonly manufacturer: string;
  readonly orderNumber: string;
  readonly type: string;
  readonly description: string;
  readonly category: string;
  readonly price: { readonly amount: number; readonly currency: string } | null;
  readonly total: number | null;
  readonly devices: string;
}

function bomRow(position: number, s: BomSpec): TemplateRow {
  const sep = ',';
  const money = (v: number | null): string => (v === null ? '' : formatMoney(v, sep));
  const cells = [
    '',
    String(position),
    formatScaledBig(BigInt(s.quantity), 1000, sep),
    s.unit === 'piece' ? 'Stk' : 'm',
    s.manufacturer,
    s.orderNumber,
    s.type,
    s.description,
    s.category,
    '',
    money(s.price?.amount ?? null),
    money(s.total),
    s.devices,
  ];
  const values: ReportCellValue[] = [
    '',
    position,
    s.quantity,
    s.unit === 'piece' ? 'Stk' : 'm',
    s.manufacturer,
    s.orderNumber,
    s.type,
    s.description,
    s.category,
    '',
    s.price,
    s.total === null || s.price === null ? null : { amount: s.total, currency: s.price.currency },
    s.devices,
  ];
  return { kind: 'data', cells, values };
}

export function syntheticBomTable(): TemplateTable {
  const groupM1: TemplateGroup = {
    key: '+M1',
    title: '+M1',
    rows: [
      bomRow(1, {
        quantity: 2000,
        unit: 'piece',
        manufacturer: 'BWS',
        orderNumber: 'M-100',
        type: 'MS-1',
        description: 'Motorschutzschalter',
        category: 'Schaltgeräte',
        price: { amount: 125_000, currency: 'EUR' },
        total: 250_000,
        devices: '-Q1, -Q2',
      }),
      bomRow(2, {
        quantity: 1000,
        unit: 'piece',
        manufacturer: 'ABC',
        orderNumber: 'A-7',
        type: 'Endschalter',
        description: 'Endschalter Rolle',
        category: 'Sensorik',
        price: { amount: 99_900, currency: 'EUR' },
        total: 99_900,
        devices: '-B1',
      }),
    ],
  };
  const groupS1: TemplateGroup = {
    key: '+S1',
    title: '+S1',
    rows: [
      bomRow(1, {
        quantity: 12_500,
        unit: 'meter',
        manufacturer: 'KAB',
        orderNumber: 'K-10',
        type: 'Motorleitung 4G1,5',
        description: 'Motorleitung',
        category: 'Leitungen',
        price: { amount: 18_500, currency: 'EUR' },
        total: 231_250,
        devices: '-W1',
      }),
      bomRow(2, {
        quantity: 4000,
        unit: 'piece',
        manufacturer: 'BWS',
        orderNumber: 'U-3',
        type: 'Netzteil',
        description: 'Netzteil 24 V',
        category: 'Stromversorgung',
        price: { amount: 50_000, currency: 'USD' },
        total: 200_000,
        devices: '-G1',
      }),
      bomRow(3, {
        quantity: 1000,
        unit: 'piece',
        manufacturer: '',
        orderNumber: 'X-1',
        type: 'Kleinteil',
        description: 'Kleinteil ohne Preis',
        category: '',
        price: null,
        total: null,
        devices: '-X9',
      }),
      {
        kind: 'warning',
        cells: ['+S1', 'Kabellänge fehlt (-W3)', ...Array.from({ length: 11 }, () => '')],
      },
    ],
  };
  return {
    kind: 'billOfMaterials',
    language: 'de',
    title: 'Stückliste',
    columns: reportColumns('billOfMaterials', 'de'),
    groups: [groupM1, groupS1],
  };
}
