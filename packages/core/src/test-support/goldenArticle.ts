import type { Article, ArticleAssignment, ArticleOwnerRef } from '../contracts/articles';
import { QuantityScale } from '../contracts/articles';
import type { DocumentSnapshot, EntityId } from '../contracts/document';
import { createSequentialIdGenerator } from './ids';
import { buildGoldenTerminalCable } from './goldenTerminalCable';

/**
 * Beispielprojekt „Förderband mit Artikeln“ (docs/plans/M6.md, Abschnitt „Beispielprojekt“): das M5-Förderband
 * (`buildGoldenTerminalCableDocument()`) plus 31 Projektartikel und deren Zuordnungen. Alle Hersteller,
 * Nummern und Preise sind frei erfunden, Datenblatt-Links nur unter `https://example.invalid/`.
 *
 * Änderungen gegenüber dem M5-Förderband (wie in `test/fixtures/m6/README.md` gelesen):
 * - Kabellängen `-W1` 12 000 mm, `-W2` 8 500 mm (1/100 mm), `-W3` ohne Länge.
 * - Funktionstexte: `-P1` „Meldeleuchte „Teil erkannt““, Kabel-Devices ohne Funktionstext.
 * Typbezeichnungen der Artikel sind leer (Plan nennt keine). Deterministisch (IDs `golden-art-…`).
 */

const NORD = 'Beispielwerk Nord';
const SUED = 'Beispielwerk Süd';

/** Preis in Euro-Cent-Schreibweise → 1/10 000 EUR (`48.90` → 489 000), ohne Gleitkomma. */
function eur(text: string): number {
  const [whole = '0', frac = ''] = text.split('.');
  return Number(whole) * 10_000 + Number(frac.padEnd(4, '0'));
}

interface ArticleSpec {
  readonly order: string;
  readonly maker: typeof NORD | typeof SUED;
  readonly description: string;
  readonly price: string;
  readonly unit?: 'meter';
  /** Zubehör: Bestellnummer (derselbe Hersteller), Menge je Einheit. */
  readonly accessory?: string;
}

const ArticleSpecs: readonly ArticleSpec[] = [
  { order: 'BWN-HS-325', maker: NORD, description: 'Hauptschalter 3-polig 25 A', price: '48.90' },
  {
    order: 'BWN-LS-3C16',
    maker: NORD,
    description: 'Leitungsschutzschalter 3-polig C16',
    price: '39.50',
  },
  {
    order: 'BWN-SC-9-24',
    maker: NORD,
    description: 'Schütz 4 kW, Spule 24 V DC',
    price: '62.00',
    accessory: 'BWN-HB-11',
  },
  { order: 'BWN-HB-11', maker: NORD, description: 'Hilfsschalterblock 1S+1Ö', price: '12.40' },
  { order: 'BWN-OR-6', maker: NORD, description: 'Überlastrelais 4–6 A', price: '41.30' },
  { order: 'BWN-MOT-075', maker: NORD, description: 'Drehstrommotor 0,75 kW', price: '485.00' },
  {
    order: 'BWN-MOT-075-US',
    maker: NORD,
    description: 'Drehstrommotor 0,75 kW, Ausführung USA',
    price: '520.00',
  },
  { order: 'BWN-DK-4', maker: NORD, description: 'Durchgangsklemme 4 mm²', price: '0.95' },
  { order: 'BWN-NT-4', maker: NORD, description: 'N-Trennklemme 4 mm²', price: '2.10' },
  { order: 'BWN-PE-4', maker: NORD, description: 'Schutzleiterklemme 4 mm²', price: '3.30' },
  { order: 'BWN-DK-2.5', maker: NORD, description: 'Durchgangsklemme 2,5 mm²', price: '0.82' },
  { order: 'BWN-PE-2.5', maker: NORD, description: 'Schutzleiterklemme 2,5 mm²', price: '2.90' },
  { order: 'BWN-DS-2.5', maker: NORD, description: 'Doppelstockklemme 2,5 mm²', price: '1.95' },
  { order: 'BWN-AP-4', maker: NORD, description: 'Abschlussplatte 4 mm²', price: '0.40' },
  { order: 'BWN-AP-2.5', maker: NORD, description: 'Abschlussplatte 2,5 mm²', price: '0.35' },
  { order: 'BWN-TP-2.5', maker: NORD, description: 'Trennplatte 2,5 mm²', price: '0.45' },
  {
    order: 'BWN-EW-35',
    maker: NORD,
    description: 'Endwinkel für Tragschiene 35 mm',
    price: '0.60',
  },
  { order: 'BWN-SB-10', maker: NORD, description: 'Steckbrücke 10-polig', price: '4.80' },
  {
    order: 'BWN-KAB-4G1.5',
    maker: NORD,
    description: 'Motorleitung 4G1,5',
    price: '2.15',
    unit: 'meter',
  },
  {
    order: 'BWN-KAB-4X0.75-C',
    maker: NORD,
    description: 'Steuerleitung 4x0,75 geschirmt',
    price: '1.85',
    unit: 'meter',
  },
  {
    order: 'BWS-KAB-3X0.34',
    maker: SUED,
    description: 'Sensorleitung 3x0,34',
    price: '0.98',
    unit: 'meter',
  },
  { order: 'BWS-ML-KOPF-GN', maker: SUED, description: 'Leuchtmelderkopf grün', price: '6.80' },
  { order: 'BWS-LED-24', maker: SUED, description: 'LED-Element 24 V', price: '4.20' },
  { order: 'BWS-DT-KOPF-RT', maker: SUED, description: 'Drucktasterkopf rot', price: '7.90' },
  { order: 'BWS-DT-KOPF-GN', maker: SUED, description: 'Drucktasterkopf grün', price: '7.90' },
  { order: 'BWS-KE-OE', maker: SUED, description: 'Kontaktelement Öffner', price: '3.60' },
  { order: 'BWS-KE-SL', maker: SUED, description: 'Kontaktelement Schließer', price: '3.60' },
  { order: 'BWS-HALT-3', maker: SUED, description: 'Befestigungshalter 3-fach', price: '1.10' },
  {
    order: 'BWS-NS-M12',
    maker: SUED,
    description: 'Näherungsschalter induktiv M12 PNP',
    price: '24.50',
    accessory: 'BWS-BW-M12',
  },
  { order: 'BWS-BW-M12', maker: SUED, description: 'Befestigungswinkel M12', price: '3.20' },
  { order: 'BWS-STV-M12-4', maker: SUED, description: 'Steckverbinder M12 4-polig', price: '9.80' },
];

/** IDs des Beispielprojekts für Tests. */
export interface GoldenArticleIds {
  /** Projektartikel nach Bestellnummer. */
  readonly articles: Readonly<Record<string, EntityId>>;
  /** Betriebsmittel nach Produktkennzeichen (`Q1`, `X10`, `W1` …). */
  readonly devices: Readonly<Record<string, EntityId>>;
  /** Zuordnungen in Erzeugungsreihenfolge (gleiche Reihenfolge wie im Plan). */
  readonly assignments: readonly EntityId[];
  /** Kabel nach Produktkennzeichen (`W1`…). */
  readonly cables: Readonly<Record<string, EntityId>>;
}

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Beispielprojekt „Förderband mit Artikeln“ (31 Projektartikel, 38 Zuordnungen). */
export function buildGoldenArticleDocument(): DocumentSnapshot {
  return buildGoldenArticle().snapshot;
}

/** Wie `buildGoldenArticleDocument`, zusätzlich mit den IDs für Tests. */
export function buildGoldenArticle(): {
  readonly snapshot: DocumentSnapshot;
  readonly ids: GoldenArticleIds;
} {
  const base = buildGoldenTerminalCable().snapshot;
  const gen = createSequentialIdGenerator('golden-art');

  // --- Änderungen am M5-Förderband ------------------------------------------------------------
  const deviceByCode = new Map(base.devices.map((d) => [d.productCode, d] as const));
  const dev = (code: string): EntityId => deviceByCode.get(code)?.id ?? '';
  const lengths: Readonly<Record<string, number | null>> = { W1: 1_200_000, W2: 850_000, W3: null };
  const lengthByDevice = new Map(Object.entries(lengths).map(([c, l]) => [dev(c), l] as const));
  const cables = base.cables.map((c) => ({ ...c, length: lengthByDevice.get(c.deviceId) ?? null }));
  const devices = base.devices.map((d) => {
    if (d.productCode === 'P1') return { ...d, description: 'Meldeleuchte „Teil erkannt“' };
    if (/^W\d$/.test(d.productCode)) return { ...d, description: '' };
    return d;
  });

  // --- Projektartikel -------------------------------------------------------------------------
  const makerOf = new Map(ArticleSpecs.map((s) => [s.order, s.maker] as const));
  const articles: Article[] = ArticleSpecs.map((s) => ({
    id: gen(),
    manufacturer: s.maker,
    orderNumber: s.order,
    typeDesignation: '',
    description: s.description,
    category: '',
    unit: s.unit === 'meter' ? 'meter' : 'piece',
    price: { amount: eur(s.price), currency: 'EUR' },
    dimensions:
      s.order === 'BWN-SC-9-24'
        ? { width: 4_500, height: 7_800, depth: 9_000 }
        : { width: null, height: null, depth: null },
    datasheetUrl:
      s.order === 'BWN-SC-9-24' ? 'https://example.invalid/datenblatt/BWN-SC-9-24.pdf' : '',
    eclassCode: s.order === 'BWN-SC-9-24' ? '99-01-01-01' : '',
    eclassVersion: s.order === 'BWN-SC-9-24' ? '14.0' : '',
    accessories:
      s.accessory === undefined
        ? []
        : [
            {
              manufacturer: makerOf.get(s.accessory) ?? '',
              orderNumber: s.accessory,
              quantity: QuantityScale,
            },
          ],
    properties: {},
  }));
  const articleId = (order: string): EntityId =>
    articles.find((a) => a.orderNumber === order)?.id ?? '';

  // --- Zuordnungen ----------------------------------------------------------------------------
  const assignments: ArticleAssignment[] = [];
  const counters = new Map<string, number>();
  const assign = (
    owner: ArticleOwnerRef,
    order: string,
    options: Partial<
      Pick<ArticleAssignment, 'quantity' | 'quantityMode' | 'purpose' | 'variant'>
    > = {},
  ): void => {
    const key = `${owner.kind}\u0000${owner.id}`;
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    assignments.push({
      id: gen(),
      articleId: articleId(order),
      owner,
      sortIndex: n * 10,
      quantity: QuantityScale,
      quantityMode: 'fixed',
      purpose: 'part',
      variant: '',
      ...options,
    });
  };
  const device = (code: string): ArticleOwnerRef => ({ kind: 'device', id: dev(code) });
  assign(device('Q1'), 'BWN-HS-325');
  assign(device('F1'), 'BWN-LS-3C16');
  assign(device('K1'), 'BWN-SC-9-24');
  assign(device('F2'), 'BWN-OR-6');
  assign(device('M1'), 'BWN-MOT-075');
  assign(device('M1'), 'BWN-MOT-075-US', { variant: 'USA' });
  assign(device('B1'), 'BWS-NS-M12');
  assign(device('P1'), 'BWS-ML-KOPF-GN');
  assign(device('P1'), 'BWS-LED-24');
  assign(device('P1'), 'BWS-HALT-3');
  assign(device('S1'), 'BWS-DT-KOPF-RT');
  assign(device('S1'), 'BWS-KE-OE');
  assign(device('S1'), 'BWS-HALT-3');
  assign(device('S2'), 'BWS-DT-KOPF-GN');
  assign(device('S2'), 'BWS-KE-SL');
  assign(device('S2'), 'BWS-HALT-3');
  assign(device('X10'), 'BWS-STV-M12-4');

  const typeByName = new Map(base.terminalTypes.map((t) => [t.name, t.id] as const));
  const type = (name: string): ArticleOwnerRef => ({
    kind: 'terminalType',
    id: typeByName.get(name) ?? '',
  });
  const dk4 = type('Durchgangsklemme 4 mm²');
  assign(dk4, 'BWN-DK-4');
  assign(dk4, 'BWN-AP-4', { purpose: 'endPlate' });
  assign(type('N-Trennklemme 4 mm²'), 'BWN-NT-4');
  const pe4 = type('Schutzleiterklemme 4 mm²');
  assign(pe4, 'BWN-PE-4');
  assign(pe4, 'BWN-AP-4', { purpose: 'endPlate' });
  const dk25 = type('Durchgangsklemme 2,5 mm²');
  assign(dk25, 'BWN-DK-2.5');
  assign(dk25, 'BWN-AP-2.5', { purpose: 'endPlate' });
  const pe25 = type('Schutzleiterklemme 2,5 mm²');
  assign(pe25, 'BWN-PE-2.5');
  assign(pe25, 'BWN-AP-2.5', { purpose: 'endPlate' });
  assign(type('Doppelstockklemme 2,5 mm²'), 'BWN-DS-2.5');

  // Endwinkel (je Leiste zwei) und Trennplatte; Einträge nach Leistenreihenfolge
  const stripOfCode = new Map(base.terminalStrips.map((s) => [s.deviceId, s.id] as const));
  const entryOwner = (id: EntityId): ArticleOwnerRef => ({ kind: 'stripEntry', id });
  const entries = [...base.stripEntries].sort(
    (a, b) =>
      (a.stripId < b.stripId ? -1 : a.stripId > b.stripId ? 1 : 0) || a.sortIndex - b.sortIndex,
  );
  for (const code of ['X1', 'X2', 'X3']) {
    const stripId = stripOfCode.get(dev(code));
    for (const e of entries) {
      if (e.stripId !== stripId || e.kind !== 'accessory') continue;
      if (e.accessory === 'endBracket') assign(entryOwner(e.id), 'BWN-EW-35');
      else if (e.accessory === 'partitionPlate') assign(entryOwner(e.id), 'BWN-TP-2.5');
    }
  }
  for (const b of base.terminalBridges) {
    assign({ kind: 'terminalBridge', id: b.id }, 'BWN-SB-10');
  }
  const cableTypeId = new Map(base.cableTypes.map((t) => [t.name, t.id] as const));
  const cableType = (name: string): ArticleOwnerRef => ({
    kind: 'cableType',
    id: cableTypeId.get(name) ?? '',
  });
  const perLength = { quantityMode: 'perCableLength', quantity: QuantityScale } as const;
  assign(cableType('Motorleitung 4G1,5'), 'BWN-KAB-4G1.5', perLength);
  assign(cableType('Steuerleitung 4x0,75 geschirmt'), 'BWN-KAB-4X0.75-C', perLength);
  assign(cableType('Sensorleitung 3x0,34'), 'BWS-KAB-3X0.34', perLength);

  const snapshot: DocumentSnapshot = {
    ...base,
    sessionId: 'golden-art-session',
    devices: sortById(devices),
    cables: sortById(cables),
    articles: sortById(articles),
    articleAssignments: sortById(assignments),
  };
  return {
    snapshot,
    ids: {
      articles: Object.fromEntries(articles.map((a) => [a.orderNumber, a.id])),
      devices: Object.fromEntries(devices.map((d) => [d.productCode, d.id])),
      assignments: assignments.map((a) => a.id),
      cables: Object.fromEntries(
        cables.map((c) => [devices.find((d) => d.id === c.deviceId)?.productCode ?? '', c.id]),
      ),
    },
  };
}
