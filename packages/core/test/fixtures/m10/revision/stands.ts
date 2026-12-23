/**
 * Stand A und Stand B des Beispielprojekts „Förderband mit SPS“ (M10, Aufgabe T4). Bedeutung der zehn
 * Änderungen: README.md. Die Stände entstehen durch direktes Bearbeiten des Schnappschusses, damit jede
 * Änderung genau das ändert, was dort steht.
 */
import type {
  Article,
  ArticleAssignment,
  Device,
  DocumentSnapshot,
  EntityId,
  Page,
  PageObject,
  Revision,
  RevisionPage,
  StripEntry,
  SymbolInstanceObject,
  TextObject,
} from '../../../../src/index';
import { BuiltinIds } from '../../../../src/index';
import { buildGoldenPlc, createSequentialIdGenerator } from '../../../../src/test-support/index';

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`m10/revision: ${what} fehlt`);
  return value;
}

export interface RevisionStands {
  readonly before: DocumentSnapshot;
  readonly after: DocumentSnapshot;
}

export function buildRevisionStands(): RevisionStands {
  const gen = createSequentialIdGenerator('m10-rev');
  const base = buildGoldenPlc().snapshot;

  const device = (code: string): Device =>
    must(
      base.devices.find((d) => d.productCode === code),
      code,
    );
  const page = (number: number): Page =>
    must(
      base.pages.find((p) => p.number === number),
      `Seite ${String(number)}`,
    );
  const p1 = page(1);
  const p2 = page(2);
  const p3 = page(3);
  const symbolId = (key: string): EntityId =>
    must(
      base.projectSymbols.find((s) => s.definition.key === key),
      key,
    ).id;

  // --- Stand A: Grundprojekt plus zwei Seiten, -K3 und ein Artikel an -K2 ------------------------
  const newPage = (number: number, title: string): Page => ({ ...p3, id: gen(), number, title });
  const p4 = newPage(4, 'Freigaben');
  const p5 = newPage(5, 'Reserve');

  const k3: Device = { ...device('K2'), id: gen(), productCode: 'K3', description: 'Hilfsschütz' };
  let z = 10_000;
  const symbol = (
    pageId: EntityId,
    key: string,
    deviceId: EntityId,
    role: 'main' | 'secondary',
    x: number,
    y: number,
  ): SymbolInstanceObject => ({
    id: gen(),
    pageId,
    layerId: BuiltinIds.layers.symbols,
    z: z++,
    kind: 'symbol',
    symbolId: symbolId(key),
    deviceId,
    role,
    position: { x, y },
    rotation: 0,
    mirrored: false,
    connectionNames: {},
    textPlacements: {},
  });
  const text = (pageId: EntityId, content: string): TextObject => ({
    id: gen(),
    pageId,
    layerId: BuiltinIds.layers.text,
    z: z++,
    kind: 'text',
    position: { x: 4_000, y: 4_000 },
    content,
    height: 350,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'baseline',
    font: 'standard',
    color: null,
  });
  const k3Coil = symbol(p2.id, 'coil.contactor', k3.id, 'main', 13_600, 16_800);
  const k3Contact = symbol(p4.id, 'contact.no', k3.id, 'secondary', 4_000, 4_000);
  const reserveText = text(p5.id, 'Reserve für Erweiterung');

  const article = (orderNumber: string, description: string): Article => ({
    id: gen(),
    manufacturer: 'Beispielwerk Nord',
    orderNumber,
    typeDesignation: '',
    description,
    category: '',
    unit: 'piece',
    price: null,
    dimensions: { width: null, height: null, depth: null },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: [],
    properties: {},
  });
  const oldArticle = article('BWN-HR-24', 'Hilfsschütz 24 V DC');
  const assignment: ArticleAssignment = {
    id: gen(),
    articleId: oldArticle.id,
    owner: { kind: 'device', id: device('K2').id },
    sortIndex: 10,
    quantity: 1_000,
    quantityMode: 'fixed',
    purpose: 'part',
    variant: '',
  };

  const before: DocumentSnapshot = {
    ...base,
    sessionId: 'm10-revision-a',
    pages: sortById([...base.pages, p4, p5]),
    devices: sortById([...base.devices, k3]),
    pageObjects: sortById([...base.pageObjects, k3Coil, k3Contact, reserveText]),
    articles: [oldArticle],
    articleAssignments: [assignment],
  };

  // --- Die zehn Änderungen ----------------------------------------------------------------------
  const objects = new Map<EntityId, PageObject>(before.pageObjects.map((o) => [o.id, o]));

  // 1 Leitungsquerschnitt: Leitung 24V → -X3:1 auf Seite 2 von 0,75 auf 1,5 mm².
  const connector24 = must(
    before.pageObjects.find(
      (o) =>
        o.kind === 'potentialConnector' &&
        o.pageId === p2.id &&
        before.potentials.find((p) => p.id === o.potentialId)?.name === '24V',
    ),
    'Verbinder 24V Seite 2',
  );
  const wire = must(
    before.pageObjects.find(
      (o) => o.kind === 'wire' && o.from.type === 'connector' && o.from.objectId === connector24.id,
    ),
    'Leitung 26',
  );
  if (wire.kind !== 'wire') throw new Error('m10/revision: keine Leitung');
  objects.set(wire.id, { ...wire, attributes: { ...wire.attributes, crossSection: 1_500 } });

  // 3 Verschobenes Symbol: -P1 auf Seite 2 um 4 mm nach rechts.
  const lamp = must(
    before.pageObjects.find((o) => o.kind === 'symbol' && o.deviceId === device('P1').id),
    '-P1',
  );
  if (lamp.kind !== 'symbol') throw new Error('m10/revision: kein Symbol');
  objects.set(lamp.id, { ...lamp, position: { x: lamp.position.x + 400, y: lamp.position.y } });

  // 4 Neue Seite /6 „Wartung“. 5 Gelöschte Seite /5 „Reserve“ samt Text.
  const p6 = newPage(6, 'Wartung');
  const maintenanceText = text(p6.id, 'Wartungsplan');
  objects.set(maintenanceText.id, maintenanceText);
  objects.delete(reserveText.id);

  // 7 Klemme eingefügt: -X3:7 (2,5 mm²) zwischen -X3:6 und Endplatte, Darstellung auf Seite 2.
  const strip = must(
    base.terminalStrips.find((s) => s.deviceId === device('X3').id),
    '-X3',
  );
  const terminal6 = must(
    base.stripEntries.find(
      (e) => e.stripId === strip.id && e.kind === 'terminal' && e.name === '6',
    ),
    '-X3:6',
  );
  if (terminal6.kind !== 'terminal') throw new Error('m10/revision: keine Klemme');
  const terminal7: StripEntry = { ...terminal6, id: gen(), name: '7', sortIndex: 85 };
  const terminal7Symbol: SymbolInstanceObject = {
    ...symbol(p2.id, 'terminal', device('X3').id, 'secondary', 28_000, 4_800),
    stripAssignments: {
      c1: { entryId: terminal7.id, level: 1 },
      c2: { entryId: terminal7.id, level: 1 },
    },
  };
  objects.set(terminal7Symbol.id, terminal7Symbol);

  // 10 Spule auf andere Seite verschoben: -K3 von Seite 2 nach Seite 1. Seite 4 ändert sich nur abgeleitet.
  objects.set(k3Coil.id, { ...k3Coil, pageId: p1.id, position: { x: 24_000, y: 9_600 } });

  const newArticle = article('BWN-HR-24N', 'Hilfsschütz 24 V DC, Nachfolger');

  const after: DocumentSnapshot = {
    ...before,
    sessionId: 'm10-revision-b',
    pages: sortById([
      // 9 Seitentitel von Seite 1.
      ...before.pages
        .filter((p) => p.id !== p5.id)
        .map((p) => (p.id === p1.id ? { ...p, title: 'Hauptstromkreis' } : p)),
      p6,
    ]),
    // 2 Umbenanntes Gerät: -S3 heißt jetzt -S4.
    devices: before.devices.map((d) => (d.productCode === 'S3' ? { ...d, productCode: 'S4' } : d)),
    pageObjects: sortById([...objects.values()]),
    stripEntries: sortById([...before.stripEntries, terminal7]),
    // 8 Kanaladresse: -A2 Kanal 1 von E0.1 auf E1.1.
    plcChannels: before.plcChannels.map((c) =>
      c.address?.byte === 0 &&
      c.address.bit === 1 &&
      before.plcModules.find((m) => m.id === c.moduleId)?.deviceId === device('A2').id
        ? { ...c, address: { byte: 1, bit: 1 } }
        : c,
    ),
    // 6 Artikel getauscht: -K2 bekommt den Nachfolger, der alte Artikel bleibt im Projekt.
    articles: sortById([oldArticle, newArticle]),
    articleAssignments: [{ ...assignment, articleId: newArticle.id }],
  };
  return { before, after };
}

/**
 * Revisionsliste zum Bericht (Aufgabe T7): A ist Stand A, B ist Stand B. Die Seitenliste von B steht von
 * Hand in `comparison.expected.json` (`pages`), die Notizen unter `revisions`.
 */
export function buildRevisions(
  stands: RevisionStands,
  expected: {
    readonly pages: readonly {
      readonly designation: string;
      readonly title: string;
      readonly change: string;
    }[];
    readonly revisions: readonly (Omit<Revision, 'id' | 'pages' | 'stateChecksum'> & {
      readonly notes: Readonly<Record<string, string>>;
    })[];
  },
): Revision[] {
  const gen = createSequentialIdGenerator('m10-rev-list');
  const pageByNumber = (designation: string): Page => {
    const number = Number(designation.slice(designation.lastIndexOf('/') + 1));
    return must(
      [...stands.after.pages, ...stands.before.pages].find((p) => p.number === number),
      designation,
    );
  };
  return expected.revisions.map(({ notes, ...revision }, index) => {
    const pages: RevisionPage[] =
      index === 0
        ? stands.before.pages
            .slice()
            .sort((a, b) => a.number - b.number)
            .map((p) => ({
              pageId: p.id,
              designation: `=A1+S1/${String(p.number)}`,
              title: p.title,
              change: 'initial',
              note: '',
            }))
        : expected.pages.map((p) => ({
            pageId: pageByNumber(p.designation).id,
            designation: p.designation,
            title: p.title,
            change: p.change as RevisionPage['change'],
            note: notes[p.designation] ?? '',
          }));
    return { ...revision, id: gen(), pages, stateChecksum: String(index + 1).repeat(64) };
  });
}
