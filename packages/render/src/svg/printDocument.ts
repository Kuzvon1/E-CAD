/**
 * Druckdokument (M15, ADR 0092): HTML mit einem SVG je Blatt, ohne Skript. Maße stehen in Millimetern im
 * Dokument, `@page` nennt das Papier mit Rand 0; Chromium skaliert nichts. Adressen nur `font.ttf` und
 * `image/<hash>`.
 */
import type { BuildPrintDocument, ImageRef, PageDisplayList, PlannedPrintSheet } from '@ecad/core';
import { ImageLimits, PageFormats } from '@ecad/core';
import { createSvgBackend, type SvgImageHref } from './svg';

/** Inhalt der Richtlinie; Main setzt dieselbe zusätzlich als Antwortkopf. */
export const PrintContentSecurityPolicy =
  "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'";

const HashPattern = new RegExp(ImageLimits.hashPattern);

/** Bilder werden verwiesen; alles außer einer Prüfsumme ergibt den Rahmen mit Kreuz. */
export const printImageHref: SvgImageHref = ({ hash }: ImageRef) =>
  HashPattern.test(hash) ? `image/${hash}` : null;

/** 1/100 mm als Millimeter. */
const mm = (value: number): string => `${String(Number((value / 100).toFixed(4)) + 0)}mm`;

/** Zeichen, die in HTML nicht stehen dürfen (Steuerzeichen, einzelne Ersatzzeichen). */
const Forbidden =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

function sheetSvg(page: PageDisplayList, sheet: PlannedPrintSheet, href: SvgImageHref): string {
  const svg = createSvgBackend(href);
  svg.begin(page.sheetWidth, page.sheetHeight);
  for (const item of page.items) for (const command of item.commands) svg.draw(command);
  svg.end();
  const { factor, offsetX, offsetY } = sheet;
  // Der Faktor steckt in der Größe des SVG, die `viewBox` bleibt das Blatt.
  const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${mm(page.sheetWidth * factor)}" height="${mm(page.sheetHeight * factor)}" viewBox="0 0 ${String(page.sheetWidth)} ${String(page.sheetHeight)}" style="left:${mm(offsetX)};top:${mm(offsetY)}">`;
  const body = svg.toString();
  return head + body.slice(body.indexOf('\n'));
}

export const buildPrintDocument: BuildPrintDocument = (job, pages, availableImages) => {
  if (pages.length !== job.sheets.length || pages.length === 0) {
    throw new RangeError('buildPrintDocument: Blätter und Seiten passen nicht zusammen');
  }
  // Ein Verweis ohne Daten bliebe beim Drucken einfach leer.
  const available = availableImages === undefined ? null : new Set(availableImages);
  const href: SvgImageHref = (image) =>
    available === null || available.has(image.hash) ? printImageHref(image) : null;
  const format = PageFormats[job.paper];
  const landscape = job.orientation === 'landscape';
  const width = mm(landscape ? format.height : format.width);
  const height = mm(landscape ? format.width : format.height);
  const style = [
    `@page { size: ${width} ${height}; margin: 0; }`,
    `@font-face { font-family: 'ECAD Standard'; src: url('font.ttf') format('truetype'); }`,
    'html, body { margin: 0; padding: 0; }',
    '* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }',
    `section { position: relative; width: ${width}; height: ${height}; overflow: hidden; break-after: page; }`,
    'section:last-of-type { break-after: auto; }',
    'svg { position: absolute; display: block; }',
    // Mehrere Leerzeichen bleiben wie auf dem Bildschirm und im PDF.
    'text { white-space: pre; }',
  ];
  const sections = job.sheets.flatMap((sheet, i) => {
    const page = pages[i];
    return page === undefined ? [] : [`<section>\n${sheetSvg(page, sheet, href)}</section>`];
  });
  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${PrintContentSecurityPolicy}">`,
    '<title>ECAD Studio</title>',
    '<style>',
    ...style,
    '</style>',
    '</head>',
    '<body>',
    ...sections,
    '</body>',
    '</html>',
    '',
  ]
    .join('\n')
    .replace(Forbidden, '');
};
