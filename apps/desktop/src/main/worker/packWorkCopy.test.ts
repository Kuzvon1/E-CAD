/**
 * M12 T1: Der Worker liest die Arbeitskopie selbst (ADR 0076). Bytes und Prüfsumme müssen gleich dem bisherigen
 * Weg sein (Schnappschuss in Main lesen, dann packen).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diffSnapshots } from '@ecad/core';
import {
  ProjectJsonDocumentVersion,
  type DocumentSnapshot,
  type EcadResult,
  type ProjectDocumentSession,
} from '@ecad/core/contracts';
import * as fixtures from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { packContent, packState } from './stateArchive';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'pack' });
let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-pack-'));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function value<T>(result: EcadResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

async function sessionWith(target: DocumentSnapshot): Promise<ProjectDocumentSession> {
  const store = createProjectStore({ workDir: dir, appVersion: '0', logger });
  const session = value(await store.createNew({ name: 'Förderanlage', description: 'Süd' }));
  const empty = value(await session.loadDocument());
  const changeSet = value(diffSnapshots(empty, target));
  value(await session.applyChanges({ sessionId: session.sessionId, baseRevision: 0, changeSet }));
  return session;
}

async function compare(target: DocumentSnapshot): Promise<void> {
  const session = await sessionWith(target);
  try {
    const { name, description } = value(await session.getInfo());
    const loaded = value(await session.loadDocument());
    const before = value(
      packContent({
        documentVersion: ProjectJsonDocumentVersion,
        content: {
          name,
          description,
          snapshot: { ...loaded, revisions: [], sessionId: '', revision: 0 },
        },
      }),
    );
    const after = value(
      await session.withWorkCopy((workCopyPath) =>
        Promise.resolve(packState({ workCopyPath, documentVersion: ProjectJsonDocumentVersion })),
      ),
    );
    expect(after.checksum).toBe(before.checksum);
    expect(Buffer.from(after.packed).equals(Buffer.from(before.packed))).toBe(true);
  } finally {
    await session.close();
  }
}

const golden = [
  'buildGoldenDocument',
  'buildGoldenDeviceDocument',
  'buildGoldenWiringDocument',
  'buildGoldenCrossReferenceDocument',
  'buildGoldenTerminalCableDocument',
  'buildGoldenArticleDocument',
  'buildGoldenPlcDocument',
  'buildGoldenCabinetDocument',
  'buildEveryKindDocument',
] as const;

describe('Stand aus der Arbeitskopie packen', () => {
  it.each(golden)('%s: bytegleich zum bisherigen Weg', async (name) => {
    await compare(fixtures[name]());
  });

  it('20 Zufallsprojekte: bytegleich', async () => {
    for (let seed = 1; seed <= 20; seed++) await compare(fixtures.buildRandomProject(seed));
  }, 120_000);

  it('fehlende oder fremde Datei → Fehlerwert', () => {
    const missing = join(dir, 'fehlt.sqlite');
    expect(
      packState({ workCopyPath: missing, documentVersion: ProjectJsonDocumentVersion }).ok,
    ).toBe(false);
  });
});
