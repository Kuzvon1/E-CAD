import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArticleLibraryFile, type ArticleData } from '@ecad/core/contracts';
import { createArticleLibraryStore } from '@ecad/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { createArticleLibraryService, type ArticleLibraryService } from './articleLibraryService';

const logger = () => createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 't' });
const dirs: string[] = [];
const services: ArticleLibraryService[] = [];
afterEach(() => {
  for (const s of services.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const article = (orderNumber: string): ArticleData => ({
  manufacturer: 'Beispiel AG',
  orderNumber,
  typeDesignation: '',
  description: `Schütz ${orderNumber}`,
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

function setup(picks: { open?: string | null; create?: string | null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-lib-'));
  dirs.push(dir);
  let configured: string | null = null;
  const service = createArticleLibraryService({
    store: createArticleLibraryStore({ logger: logger(), now: () => new Date(0) }),
    defaultPath: join(dir, ArticleLibraryFile.defaultFileName),
    getConfiguredPath: () => configured,
    setConfiguredPath: (p) => void (configured = p),
    dialogs: {
      pickArticleLibraryOpenPath: () => Promise.resolve(picks.open ?? null),
      pickArticleLibraryCreatePath: () => Promise.resolve(picks.create ?? null),
    },
    logger: logger(),
  });
  services.push(service);
  return { dir, service, configured: () => configured };
}

describe('articleLibraryService', () => {
  it('legt den Standardstamm beim ersten Zugriff an und arbeitet darauf', () => {
    const { service } = setup();
    expect(service.info()).toMatchObject({ ok: true, value: { articleCount: 0 } });
    expect(service.upsert([article('A'), article('B')], 'addNew')).toMatchObject({
      ok: true,
      value: { added: 2 },
    });
    expect(service.search({ text: 'schütz', offset: 0, limit: 10 })).toMatchObject({
      ok: true,
      value: { total: 2 },
    });
    expect(service.getByKeys([{ manufacturer: 'Beispiel AG', orderNumber: 'A' }])).toMatchObject({
      ok: true,
    });
    expect(service.listFacets()).toMatchObject({
      ok: true,
      value: { manufacturers: ['Beispiel AG'] },
    });
    expect(service.deleteByKeys([{ manufacturer: 'Beispiel AG', orderNumber: 'A' }])).toEqual({
      ok: true,
      value: 1,
    });
  });

  it('Stamm wählen: neu anlegen, wechseln, auf Standard zurück', async () => {
    const dir0 = mkdtempSync(join(tmpdir(), 'ecad-lib2-'));
    dirs.push(dir0);
    const target = join(dir0, 'zweiter');
    const { service, configured } = setup({
      create: target,
      open: join(dir0, 'zweiter.ecadparts'),
    });
    service.upsert([article('A')], 'addNew');
    const created = await service.choose('create');
    expect(created).toMatchObject({ ok: true, value: { articleCount: 0 } });
    expect(configured()).toBe(`${target}.ecadparts`);
    service.upsert([article('Z')], 'addNew');
    // wieder auf Standard: der erste Stamm hat noch seinen Artikel
    expect(await service.choose('default')).toMatchObject({ ok: true, value: { articleCount: 1 } });
    expect(configured()).toBeNull();
    expect(await service.choose('open')).toMatchObject({ ok: true, value: { articleCount: 1 } });
    expect(configured()).toBe(join(dir0, 'zweiter.ecadparts'));
  });

  it('Abbruch ändert nichts; keine Stammdatei → gleiche verständliche Meldung ohne Pfad', async () => {
    const { dir, service, configured } = setup();
    expect(await service.choose('open')).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    const bogus = join(dir, 'fremd.ecadparts');
    writeFileSync(bogus, 'das ist kein sqlite');
    const bad = setup({ open: bogus });
    const r1 = await bad.service.choose('open');
    expect(r1).toMatchObject({
      ok: false,
      error: { code: 'FILE_CORRUPT', params: { reason: 'articleLibraryInvalid' } },
    });
    expect(JSON.stringify(r1)).not.toContain(dir);
    expect(bad.configured()).toBeNull();
    expect(configured()).toBeNull();
  });
});
