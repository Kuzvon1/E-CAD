/** Makros und Projekte für die E2E zur Makropflege (M15 T10). Alles liegt in Ordnern des Testlaufs. */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger, Macro } from '@ecad/core/contracts';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

export const macroFixture = (): Macro =>
  (
    JSON.parse(
      readFileSync(
        join(
          process.cwd(),
          '../../packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json',
        ),
        'utf8',
      ),
    ) as { macro: Macro }
  ).macro;

export const macroPath = (userDataDir: string, id: string): string =>
  join(userDataDir, 'macros', `${id}.ecadmacro.json`);

export const draftPath = (userDataDir: string, id: string): string =>
  join(userDataDir, 'macros', '.drafts', `${id}.json`);

/** Legt eine Makrodatei in die Bibliothek des Testlaufs. */
export function writeMacro(userDataDir: string, macro: Macro, formatVersion = 2): void {
  mkdirSync(join(userDataDir, 'macros'), { recursive: true });
  writeFileSync(
    macroPath(userDataDir, macro.id),
    JSON.stringify({ format: 'ecad-studio.macro', formatVersion, macro }),
    'utf8',
  );
}

export const readMacroFile = (userDataDir: string, id: string): Macro =>
  (JSON.parse(readFileSync(macroPath(userDataDir, id), 'utf8')) as { macro: Macro }).macro;

/** Prüfsummen aller Dateien der Arbeitskopie. */
export function workingCopy(userDataDir: string): Record<string, string> {
  const dir = join(userDataDir, 'working');
  return Object.fromEntries(
    readdirSync(dir)
      .filter((name) => statSync(join(dir, name)).isFile())
      .sort()
      .map((name) => [
        name,
        createHash('sha256')
          .update(readFileSync(join(dir, name)))
          .digest('hex'),
      ]),
  );
}

/** Projekt mit einem Bild auf der ersten Seite. */
export async function writeImageProject(root: string): Promise<string> {
  const { createDocumentEditor, createDocumentState, diffSnapshots, placeImage } =
    await import('@ecad/core');
  const { toDocumentSnapshot } = await import('@ecad/core');
  const { createSequentialIdGenerator, samplePng } = await import('@ecad/core/test-support');
  const { createProjectStore } = await import('@ecad/db');
  const workDir = join(root, 'working-bild');
  mkdirSync(workDir, { recursive: true });
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'Bild' });
  if (!created.ok) throw new Error(created.error.code);
  const session = created.value;
  try {
    const asset = samplePng(7, 64, 48);
    const put = await session.putImages([asset]);
    if (!put.ok) throw new Error(put.error.code);
    const current = await session.loadDocument();
    if (!current.ok) throw new Error(current.error.code);
    const state = createDocumentState(current.value);
    if (!state.ok) throw new Error(state.error.code);
    const editor = createDocumentEditor(state.value, {
      generateId: createSequentialIdGenerator('bild'),
    });
    const pageId = [...state.value.pages.keys()][0] ?? '';
    const placed = editor.execute(
      placeImage({
        pageId,
        image: asset.ref,
        origin: { x: 5000, y: 5000 },
        width: 6400,
        height: 4800,
        quarterTurns: 0,
        mirrored: false,
      }),
    );
    if (!placed.ok) throw new Error(JSON.stringify(placed.error));
    const changes = diffSnapshots(
      current.value,
      toDocumentSnapshot(editor.getState(), session.sessionId, current.value.revision),
    );
    if (!changes.ok) throw new Error(JSON.stringify(changes.error));
    const applied = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: current.value.revision,
      changeSet: changes.value,
    });
    if (!applied.ok) throw new Error(applied.error.code);
    const file = join(root, 'bild.ecad');
    const saved = await session.saveAs(file);
    if (!saved.ok) throw new Error(saved.error.code);
    return file;
  } finally {
    await session.close();
  }
}
