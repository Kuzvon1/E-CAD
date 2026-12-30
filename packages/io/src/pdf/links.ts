/**
 * Sprünge im PDF (M15, ADR 0093). Bis alle Seiten bekannt sind (Ziel braucht die Höhe der Zielseite), bleiben je
 * Verweis nur acht Zahlen; beim Schreiben wandern die Verweise jeder Seite gepackt in einen Objektstrom.
 */
import type { PageLink } from '@ecad/core';
import { PdfLinkView } from '@ecad/core';
import { PointsPerUnit, fmt } from './content';

const Width = 8;

/** Verweise mit vorhandenem Ziel als Zahlenfolge; `null`, wenn keiner übrig bleibt. */
export function packLinks(
  links: readonly PageLink[],
  pageIndex: ReadonlyMap<string, number>,
): Int32Array | null {
  const out = new Int32Array(links.length * Width);
  let n = 0;
  for (const { box, target } of links) {
    const page = pageIndex.get(target.pageId);
    if (page === undefined) continue;
    const point = target.point;
    out.set(
      [box.minX, box.minY, box.maxX, box.maxY, page, point?.x ?? 0, point?.y ?? 0, point ? 1 : 0],
      n,
    );
    n += Width;
  }
  return n === 0 ? null : out.slice(0, n);
}

export const linkCount = (packed: Int32Array): number => packed.length / Width;

/**
 * Objekte des Objektstroms einer Seite: je Verweis eine Annotation, danach das Feld `/Annots`.
 * `firstId` ist die Nummer der ersten Annotation, das Feld bekommt `firstId + Anzahl`.
 */
export function linkObjects(
  packed: Int32Array,
  firstId: number,
  sheetHeight: number,
  page: (index: number) => { readonly id: number; readonly sheetHeight: number },
): string[] {
  const pt = (v: number): string => fmt(v * PointsPerUnit);
  const bodies: string[] = [];
  const refs: string[] = [];
  for (let at = 0; at < packed.length; at += Width) {
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0, index = 0, x = 0, y = 0, hasPoint = 0] = packed.subarray(
      at,
      at + Width,
    );
    const target = page(index);
    const view =
      hasPoint === 1
        ? `/XYZ ${pt(x - PdfLinkView.offsetX)} ${pt(target.sheetHeight - y + PdfLinkView.offsetY)} ${fmt(PdfLinkView.zoom)}`
        : '/Fit';
    refs.push(`${firstId + bodies.length} 0 R`);
    bodies.push(
      `<</Type/Annot/Subtype/Link/Border[0 0 0]/Rect[${pt(x0)} ${pt(sheetHeight - y1)} ${pt(x1)} ${pt(sheetHeight - y0)}]/Dest[${target.id} 0 R${view}]>>`,
    );
  }
  bodies.push(`[${refs.join(' ')}]`);
  return bodies;
}
