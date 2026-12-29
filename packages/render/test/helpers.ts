import type {
  DocumentSnapshot,
  DocumentState,
  EntityId,
  PageDisplayList,
  ProjectInfo,
  SceneContext,
} from '@ecad/core';
import { BuiltinIds, createDocumentState } from '@ecad/core';
import type { Context2DLike } from '../src/canvas/context';

export const projectInfo: ProjectInfo = {
  projectId: '00000000-0000-4000-8000-0000000000aa',
  name: 'Testprojekt',
  description: 'Beschreibung',
  createdAt: '2026-12-18T00:00:00.000Z',
  modifiedAt: '2026-12-18T00:00:00.000Z',
  createdWithAppVersion: '0.0.0',
};

export function stateOf(snapshot: DocumentSnapshot): DocumentState {
  const res = createDocumentState(snapshot);
  if (!res.ok) throw new Error(`Zustand ungültig: ${JSON.stringify(res.error)}`);
  return res.value;
}

/**
 * Layer `crossReferences` aus (sichtbar und druckbar): M1–M3-Golden bleiben bytegleich, die
 * Querverweise (M4) prüfen eigene Golden-Dateien.
 */
export function withoutCrossReferences(snapshot: DocumentSnapshot): DocumentSnapshot {
  return {
    ...snapshot,
    layers: snapshot.layers.map((l) =>
      l.id === BuiltinIds.layers.crossReferences ? { ...l, visible: false, printable: false } : l,
    ),
  };
}

export function sceneContext(
  state: DocumentState,
  purpose: 'screen' | 'print' = 'screen',
): SceneContext {
  return { state, projectInfo, translate: (key) => key, language: 'de', purpose };
}

export function pageIdBy(snapshot: DocumentSnapshot, format: string): EntityId {
  const p = snapshot.pages.find((x) => x.format === format);
  if (!p) throw new Error(`keine Seite ${format}`);
  return p.id;
}

/** Alle Zahlen im Display-Listen-JSON (außer scaleX) sind Ganzzahlen. */
export function nonIntegerNumbers(list: PageDisplayList): { path: string; value: number }[] {
  const bad: { path: string; value: number }[] = [];
  const walk = (v: unknown, path: string): void => {
    if (typeof v === 'number') {
      if (!Number.isInteger(v) && !path.endsWith('.scaleX')) bad.push({ path, value: v });
    } else if (Array.isArray(v))
      v.forEach((x, i) => {
        walk(x, `${path}[${String(i)}]`);
      });
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    }
  };
  walk(list, 'list');
  return bad;
}

export interface Call {
  readonly name: string;
  readonly args: readonly unknown[];
}

/** Aufzeichnender Fake für den 2D-Kontext. */
export class RecordingContext implements Context2DLike {
  calls: Call[] = [];
  strokeStyle = '';
  fillStyle = '';
  lineWidth = 1;
  lineCap: CanvasLineCap = 'butt';
  lineJoin: CanvasLineJoin = 'miter';
  font = '';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';
  private rec(name: string, args: unknown[]): void {
    this.calls.push({ name, args });
  }
  save(): void {
    this.rec('save', []);
  }
  restore(): void {
    this.rec('restore', []);
  }
  setTransform(...a: [number, number, number, number, number, number]): void {
    this.rec('setTransform', a);
  }
  translate(x: number, y: number): void {
    this.rec('translate', [x, y]);
  }
  rotate(a: number): void {
    this.rec('rotate', [a]);
  }
  scale(x: number, y: number): void {
    this.rec('scale', [x, y]);
  }
  clearRect(x: number, y: number, w: number, h: number): void {
    this.rec('clearRect', [x, y, w, h]);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.rec('fillRect', [x, y, w, h]);
  }
  beginPath(): void {
    this.rec('beginPath', []);
  }
  closePath(): void {
    this.rec('closePath', []);
  }
  moveTo(x: number, y: number): void {
    this.rec('moveTo', [x, y]);
  }
  lineTo(x: number, y: number): void {
    this.rec('lineTo', [x, y]);
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.rec('rect', [x, y, w, h]);
  }
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean): void {
    this.rec('arc', [x, y, r, a0, a1, ccw]);
  }
  stroke(): void {
    this.rec('stroke', [this.strokeStyle, this.lineWidth]);
  }
  clip(): void {
    this.rec('clip', []);
  }
  fill(): void {
    this.rec('fill', [this.fillStyle]);
  }
  fillText(t: string, x: number, y: number): void {
    this.rec('fillText', [t, x, y]);
  }
  setLineDash(s: number[]): void {
    this.rec('setLineDash', [s]);
  }
  drawImage(image: unknown, x: number, y: number, w: number, h: number): void {
    this.rec('drawImage', [image, x, y, w, h]);
  }
  count(name: string): number {
    return this.calls.filter((c) => c.name === name).length;
  }
}
