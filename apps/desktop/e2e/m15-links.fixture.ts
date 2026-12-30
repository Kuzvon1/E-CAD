/** Querverweis-Beispiel als Projektdatei und ein kleiner Leser für die Sprünge einer PDF-Datei (M15 T8). */
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { ChangeSet, DocumentSnapshot, EntityChange, Logger } from '@ecad/core/contracts';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const KindKeys = [
  ['layer', 'layers'],
  ['titleBlockTemplate', 'titleBlockTemplates'],
  ['structureNode', 'structureNodes'],
  ['page', 'pages'],
  ['projectSymbol', 'projectSymbols'],
  ['device', 'devices'],
  ['potential', 'potentials'],
  ['terminalType', 'terminalTypes'],
  ['terminalStrip', 'terminalStrips'],
  ['stripEntry', 'stripEntries'],
  ['terminalBridge', 'terminalBridges'],
  ['cableType', 'cableTypes'],
  ['cable', 'cables'],
  ['cableCore', 'cableCores'],
  ['article', 'articles'],
  ['articleAssignment', 'articleAssignments'],
  ['plcStation', 'plcStations'],
  ['plcModule', 'plcModules'],
  ['plcChannel', 'plcChannels'],
  ['busNetwork', 'busNetworks'],
  ['busNode', 'busNodes'],
  ['cabinet', 'cabinets'],
  ['cabinetSurface', 'cabinetSurfaces'],
  ['cabinetRail', 'cabinetRails'],
  ['cabinetDuct', 'cabinetDucts'],
  ['cabinetPlacement', 'cabinetPlacements'],
  ['pageObject', 'pageObjects'],
] as const;

function insertAll(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  for (const [kind, key] of KindKeys) {
    const existing = new Set((base[key] as readonly { id: string }[]).map((e) => e.id));
    for (const e of target[key] as readonly { id: string }[]) {
      if (!existing.has(e.id)) {
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
      }
    }
  }
  const targetPages = new Set(target.pages.map((p) => p.id));
  for (const p of base.pages) {
    if (!targetPages.has(p.id)) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  }
  return { changes };
}

export async function createCrossReferenceFile(dir: string): Promise<string> {
  const { createProjectStore } = await import('@ecad/db');
  const { buildGoldenCrossReferenceDocument } = await import('@ecad/core/test-support');
  const store = createProjectStore({
    workDir: join(dir, 'working'),
    appVersion: '0.0.0',
    logger: silent,
  });
  const created = await store.createNew({ name: 'Querverweise' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error('loadDocument failed');
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: insertAll(base.value, buildGoldenCrossReferenceDocument()),
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${JSON.stringify(applied.error)}`);
  const file = join(dir, 'querverweise.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error('saveAs failed');
  await session.close();
  return file;
}

export interface PdfLink {
  /** Klickfläche in Punkt, Ursprung unten links. */
  readonly rect: readonly [number, number, number, number];
  /** Index der Zielseite. */
  readonly to: number;
  /** `[x, y]` bei `/XYZ`, `null` bei `/Fit`. */
  readonly view: readonly [number, number] | null;
}

export interface PdfPage {
  readonly height: number;
  readonly links: readonly PdfLink[];
}

/** Seiten in Ausgabefolge mit ihren Sprüngen; liest Objekte und Objektströme aus den Bytes. */
export function pdfLinkPages(bytes: Uint8Array): PdfPage[] {
  const text = Buffer.from(bytes).toString('latin1');
  const objects = new Map<number, string>();
  const object = /(?:^|\n)(\d+) 0 obj\n([\s\S]*?)\nendobj/g;
  for (const match of text.matchAll(object)) {
    const body = match[2] ?? '';
    const at = body.indexOf('\nstream\n');
    if (at < 0) {
      objects.set(Number(match[1]), body);
      continue;
    }
    const dict = body.slice(0, at);
    if (!dict.includes('/ObjStm')) continue;
    const from = (match.index ?? 0) + match[0].indexOf('\nstream\n') + 8;
    const length = Number(/\/Length (\d+)/.exec(dict)?.[1]);
    const data = inflateSync(bytes.subarray(from, from + length)).toString('latin1');
    const first = Number(/\/First (\d+)/.exec(dict)?.[1]);
    const numbers = data.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < numbers.length; i += 2) {
      const start = first + (numbers[i + 1] ?? 0);
      const next = numbers[i + 3];
      objects.set(
        numbers[i] ?? 0,
        data.slice(start, next === undefined ? undefined : first + next).trim(),
      );
    }
  }
  const tree = [...objects.values()].find((o) => /\/Type\s*\/Pages\b/.test(o)) ?? '';
  const ids = [...(/\/Kids\s*\[([^\]]*)\]/.exec(tree)?.[1] ?? '').matchAll(/(\d+) 0 R/g)].map((m) =>
    Number(m[1]),
  );
  const refs = (value: string): number[] =>
    [...value.matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
  return ids.map((id) => {
    const page = objects.get(id) ?? '';
    const height = Number(/\/MediaBox\s*\[\s*0 0 [\d.]+ ([\d.]+)/.exec(page)?.[1]);
    const direct = /\/Annots\s*\[([^\]]*)\]/.exec(page)?.[1];
    const indirect = /\/Annots\s+(\d+) 0 R/.exec(page)?.[1];
    const annots =
      direct !== undefined
        ? refs(direct)
        : indirect === undefined
          ? []
          : refs(objects.get(Number(indirect)) ?? '');
    const links = annots.map((annot): PdfLink => {
      const dict = objects.get(annot) ?? '';
      const numbers = (/\/Rect\s*\[([^\]]*)\]/.exec(dict)?.[1] ?? '')
        .trim()
        .split(/\s+/)
        .map(Number);
      const dest = /\/Dest\s*\[(\d+) 0 R\s*\/(XYZ|Fit)\s*([^\]]*)\]/.exec(dict);
      const [x = 0, y = 0] = (dest?.[3] ?? '').trim().split(/\s+/).map(Number);
      return {
        rect: [numbers[0] ?? 0, numbers[1] ?? 0, numbers[2] ?? 0, numbers[3] ?? 0],
        to: ids.indexOf(Number(dest?.[1])),
        view: dest?.[2] === 'XYZ' ? [x, y] : null,
      };
    });
    return { height, links };
  });
}
