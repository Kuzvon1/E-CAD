import { join } from 'node:path';
import type { EntityChange, Logger, PageObject } from '@ecad/core/contracts';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const GraphicsLayer = '00000000-0000-4000-8000-000000000101';
export const EmptyPageId = '00000000-0000-4000-9000-0000000000b2';

const stroke = { color: null, width: null, lineType: null };
const id = (n: number): string => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;

/**
 * Zwei Seiten ohne Rahmen: Seite 1 mit je einem Grafikobjekt, Seite 2 leer. Die linke obere Ecke der
 * Zeichnung liegt bei (20 mm; 20 mm), der Vorgabe des DXF-Imports.
 */
export async function createDrawingFixture(dir: string): Promise<string> {
  const { createProjectStore } = await import('@ecad/db');
  const store = createProjectStore({
    workDir: join(dir, 'working'),
    appVersion: '0.0.0',
    logger: silent,
  });
  const created = await store.createNew({ name: 'Zeichnung' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error('loadDocument failed');
  const first = base.value.pages[0];
  if (first === undefined) throw new Error('new project has no page');
  const common = (n: number) => ({ id: id(n), pageId: first.id, layerId: GraphicsLayer, z: n });
  const objects: PageObject[] = [
    {
      ...common(1),
      kind: 'line',
      start: { x: 2000, y: 2000 },
      end: { x: 12000, y: 2000 },
      stroke,
    },
    {
      ...common(2),
      kind: 'rectangle',
      origin: { x: 3000, y: 3000 },
      width: 5000,
      height: 2500,
      stroke,
      fill: null,
    },
    {
      ...common(3),
      kind: 'circle',
      center: { x: 14000, y: 6000 },
      radius: 1500,
      stroke,
      fill: null,
    },
    {
      ...common(4),
      kind: 'arc',
      center: { x: 20000, y: 10000 },
      radius: 2000,
      startAngle: 0,
      sweepAngle: 90_000,
      stroke,
    },
    {
      ...common(5),
      kind: 'text',
      position: { x: 3000, y: 9000 },
      content: 'Förderband Ø 40',
      height: 350,
      rotation: 0,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
      color: null,
    },
  ];
  const changes: EntityChange[] = [
    { kind: 'page', id: first.id, before: first, after: { ...first, templateId: null } },
    {
      kind: 'page',
      id: EmptyPageId,
      before: null,
      after: {
        ...first,
        id: EmptyPageId,
        number: first.number + 1,
        title: 'Leer',
        templateId: null,
      },
    },
    ...objects.map((after): EntityChange => ({
      kind: 'pageObject',
      id: after.id,
      before: null,
      after,
    })),
  ];
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: { changes },
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${JSON.stringify(applied.error)}`);
  const file = join(dir, 'zeichnung.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error('saveAs failed');
  await session.close();
  return file;
}

/**
 * Die Symbole des Beispielschranks zeigen keinen Funktionstext. Damit G3 ihn auf der Seite prüfen kann,
 * bekommt das Schützspulen-Symbol den Textplatz `device.description` wie in der Bibliothek.
 */
export async function showFunctionTextAtCoil(dir: string, file: string): Promise<void> {
  const { createProjectStore } = await import('@ecad/db');
  const store = createProjectStore({
    workDir: join(dir, 'working-text'),
    appVersion: '0.0.0',
    logger: silent,
  });
  const opened = await store.open(file);
  if (!opened.ok) throw new Error(`open failed: ${opened.error.code}`);
  const { session } = opened.value;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error('loadDocument failed');
  const coil = snapshot.value.projectSymbols.find((s) => s.definition.key === 'coil.contactor');
  if (coil === undefined) throw new Error('coil symbol missing');
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: {
      changes: [
        {
          kind: 'projectSymbol',
          id: coil.id,
          before: coil,
          after: {
            ...coil,
            definition: {
              ...coil.definition,
              textSlots: [
                ...coil.definition.textSlots.filter((t) => t.source !== 'device.description'),
                {
                  key: 'description',
                  source: 'device.description',
                  position: { x: -600, y: 1000 },
                  height: 250,
                  rotation: 0,
                  hAlign: 'right',
                  vAlign: 'middle',
                  keepUpright: true,
                },
              ],
            },
          },
        },
      ],
    },
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${JSON.stringify(applied.error)}`);
  const saved = await session.save();
  if (!saved.ok) throw new Error(`save failed: ${saved.error.code}`);
  await session.close();
}
