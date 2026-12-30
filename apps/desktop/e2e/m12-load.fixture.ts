/**
 * M12 Gesamtabnahme (T10): Lastprojekt „500 Seiten, 76 500 Objekte“ mit Artikeln, Klemmen, Kabeln und Schrank.
 * Grundlage ist das Beispielprojekt mit Schrank (`largeCabinetProject`), aufgefüllt mit Symbolen und Leitungen,
 * plus eine Aufbauplan-Seite. Die Datei entsteht wie beim JSON-Import über `diffSnapshots`.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { diffSnapshots, getArticleFunctionTemplate } from '@ecad/core';
import type { Article, ArticleAssignment, DocumentSnapshot, Logger } from '@ecad/core/contracts';
import {
  buildGoldenCabinet,
  generatePerfSymbols,
  generatePerfWires,
} from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { largeCabinetProject } from '../../../packages/reports/test/largeCabinet';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

export interface LoadProject {
  readonly file: string;
  readonly pages: number;
  readonly objects: number;
  readonly counts: Readonly<Record<string, number>>;
}

/** `pages` gerade; je Seite im Mittel 153 Objekte. */
export function buildLoadSnapshot(pages: number): DocumentSnapshot {
  const base = largeCabinetProject(500, pages / 2);
  const golden = buildGoldenCabinet().snapshot;
  const layout = golden.pages.find((p) => p.kind === 'cabinetLayout');
  const view = golden.pageObjects.find((o) => o.kind === 'cabinetView');
  const surface = base.cabinetSurfaces[0];
  const sample = base.pages[0];
  if (!layout || view?.kind !== 'cabinetView' || !surface || !sample) throw new Error('Schrank');
  const layoutPage = {
    ...layout,
    id: 'f1000000-0000-4000-8000-000000000001',
    number: 9999,
    functionNodeId: sample.functionNodeId,
    locationNodeId: sample.locationNodeId,
  };
  const layoutView = {
    ...view,
    id: 'f1000000-0000-4000-8000-000000000002',
    pageId: layoutPage.id,
    surfaceId: surface.id,
    scale: 20,
  };

  const target = pages * 153;
  const schematic = base.pages;
  const missing = target - base.pageObjects.length - 1;
  const projectSymbols = [...base.projectSymbols];
  const devices = [...base.devices];
  const objects: DocumentSnapshot['pageObjects'][number][] = [...base.pageObjects, layoutView];
  const symbolIds = new Map<string, string>();
  let serial = 10_000;
  schematic.forEach((page, p) => {
    const count = Math.floor(missing / schematic.length) + (p < missing % schematic.length ? 1 : 0);
    const symbolCount = Math.round(count * 0.4);
    const perf = generatePerfSymbols(page.id, symbolCount, 1000 + p);
    const wires = generatePerfWires(page.id, perf.objects, count - symbolCount, 5000 + p, {
      orthogonal: { projectSymbols: perf.projectSymbols },
    });
    for (const symbol of perf.projectSymbols) {
      const key = `${symbol.libraryId}/${symbol.definition.key}`;
      let id = symbolIds.get(key);
      if (id === undefined) {
        const known = projectSymbols.find(
          (s) => s.libraryId === symbol.libraryId && s.definition.key === symbol.definition.key,
        );
        id = known?.id ?? symbol.id;
        if (known === undefined) projectSymbols.push(symbol);
        symbolIds.set(key, id);
      }
      symbolIds.set(symbol.id, id);
    }
    for (const device of perf.devices) {
      devices.push({
        ...device,
        productCode: `K${String(serial++)}`,
        functionNodeId: page.functionNodeId,
        locationNodeId: page.locationNodeId,
      });
    }
    for (const object of perf.objects) {
      objects.push({ ...object, symbolId: symbolIds.get(object.symbolId) ?? object.symbolId });
    }
    objects.push(...wires);
  });
  return {
    ...base,
    pages: [...base.pages, layoutPage],
    projectSymbols,
    devices,
    pageObjects: objects,
  };
}

/**
 * M14: `none` wie bis M13; `functions` jedes Betriebsmittel mit einem Artikel samt Funktionen; `freeContacts` dazu
 * freie Kontakte im Kontaktspiegel.
 */
export const LoadVariants = ['none', 'functions', 'freeContacts'] as const;
export type LoadVariant = (typeof LoadVariants)[number];

/** Artikel eines dreipoligen Schützes (1 S, 1 Ö) an jedem Betriebsmittel ohne eigenes Modell. */
export function withArticleFunctions(
  base: DocumentSnapshot,
  options: { readonly freeContacts: boolean } = { freeContacts: false },
): DocumentSnapshot {
  const article: Article = {
    id: 'f2000000-0000-4000-8000-000000000001',
    manufacturer: 'Beispiel AG',
    orderNumber: 'LAST-1',
    typeDesignation: '',
    description: '',
    category: '',
    unit: 'piece',
    price: null,
    dimensions: { width: null, height: null, depth: null },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: [],
    properties: {},
    functions: getArticleFunctionTemplate('contactor3pNoNc'),
  };
  const ownModel = new Set([
    ...base.terminalStrips.map((s) => s.deviceId),
    ...base.cables.map((c) => c.deviceId),
    ...base.plcModules.map((m) => m.deviceId),
  ]);
  const added = base.devices
    .filter((d) => !ownModel.has(d.id))
    .map((d, i): ArticleAssignment => ({
      id: `f3000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      articleId: article.id,
      owner: { kind: 'device', id: d.id },
      sortIndex: 1000,
      quantity: 1000,
      quantityMode: 'fixed',
      purpose: 'part',
      variant: '',
    }));
  return {
    ...base,
    settings: {
      ...base.settings,
      crossReferences: {
        ...base.settings.crossReferences,
        ...(options.freeContacts
          ? { contactMirror: 'table' as const, contactMirrorFreeContacts: true }
          : {}),
      },
    },
    articles: [...base.articles, article],
    articleAssignments: [...base.articleAssignments, ...added],
  };
}

export async function writeLoadProject(
  root: string,
  pages: number,
  variant: LoadVariant = 'none',
): Promise<LoadProject> {
  const workDir = join(root, 'working');
  mkdirSync(workDir, { recursive: true });
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: `Lasttest ${String(pages)}` });
  if (!created.ok) throw new Error(created.error.code);
  const session = created.value;
  try {
    const plain = buildLoadSnapshot(pages);
    const target =
      variant === 'none'
        ? plain
        : withArticleFunctions(plain, { freeContacts: variant === 'freeContacts' });
    // `diffSnapshots` ist auf 200 000 Änderungen begrenzt; bei 1 000 Seiten in zwei Schritten.
    const half = new Set(
      target.pages.slice(0, Math.ceil(target.pages.length / 2)).map((p) => p.id),
    );
    const stages =
      target.pageObjects.length > 100_000
        ? [{ ...target, pageObjects: target.pageObjects.filter((o) => half.has(o.pageId)) }, target]
        : [target];
    for (const stage of stages) {
      const current = await session.loadDocument();
      if (!current.ok) throw new Error(current.error.code);
      const changeSet = diffSnapshots(current.value, stage);
      if (!changeSet.ok) throw new Error(JSON.stringify(changeSet.error));
      const applied = await session.applyChanges({
        sessionId: session.sessionId,
        baseRevision: current.value.revision,
        changeSet: changeSet.value,
      });
      if (!applied.ok) {
        throw new Error(`${applied.error.code} ${JSON.stringify(applied.error.params)}`);
      }
    }
    const file = join(root, `last-${String(pages)}.ecad`);
    const saved = await session.saveAs(file);
    if (!saved.ok) throw new Error(saved.error.code);
    return {
      file,
      pages: target.pages.length,
      objects: target.pageObjects.length,
      counts: {
        devices: target.devices.length,
        strips: target.terminalStrips.length,
        stripEntries: target.stripEntries.length,
        cables: target.cables.length,
        cores: target.cableCores.length,
        articles: target.articles.length,
        assignments: target.articleAssignments.length,
        cabinetPlacements: target.cabinetPlacements.length,
      },
    };
  } finally {
    await session.close();
  }
}
