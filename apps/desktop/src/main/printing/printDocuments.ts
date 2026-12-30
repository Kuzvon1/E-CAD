/**
 * Ausgabe in eine Datei mit mehreren Aufträgen (ADR 0092): Ein PDF je Auftrag ließe sich nicht zusammenfügen, also
 * werden die Blätter der Druckdokumente zu einem Dokument vereint. Jedes Papier bekommt eine benannte `@page`-Regel;
 * das Ergebnis von render bleibt sonst unverändert.
 */
import { PageFormats, type PrintJob } from '@ecad/core/contracts';

const BodyStart = '<body>\n';
const BodyEnd = '\n</body>';
const SectionStart = '<section>\n';

/** 1/100 mm als Millimeter. */
const mm = (value: number): string => `${String(value / 100)}mm`;

function paperCss(job: PrintJob, name: string): string {
  const { width, height } = PageFormats[job.paper];
  const landscape = job.orientation === 'landscape';
  const w = mm(landscape ? height : width);
  const h = mm(landscape ? width : height);
  return [
    `@page ${name} { size: ${w} ${h}; margin: 0; }`,
    `section.${name} { page: ${name}; width: ${w}; height: ${h}; }`,
  ].join('\n');
}

function bodyOf(html: string): { readonly from: number; readonly to: number } {
  const from = html.indexOf(BodyStart);
  const to = html.lastIndexOf(BodyEnd);
  // Texte sind maskiert: Diese Marken stehen nur im Gerüst.
  if (from < 0 || to < from) throw new Error('unexpected print document');
  return { from: from + BodyStart.length, to };
}

export function combinePrintDocuments(
  parts: readonly { readonly job: PrintJob; readonly html: string }[],
): string {
  const [first] = parts;
  if (first === undefined) throw new Error('no print document');
  if (parts.length === 1) return first.html;
  const names = new Map<string, string>();
  const rules: string[] = [];
  const sections = parts.map(({ job, html }) => {
    const paper = `${job.paper}-${job.orientation}`;
    let name = names.get(paper);
    if (name === undefined) {
      name = `p${String(names.size)}`;
      names.set(paper, name);
      rules.push(paperCss(job, name));
    }
    const { from, to } = bodyOf(html);
    return html.slice(from, to).replaceAll(SectionStart, `<section class="${name}">\n`);
  });
  const { from, to } = bodyOf(first.html);
  const head = first.html.slice(0, from).replace('</style>', () => `${rules.join('\n')}\n</style>`);
  return `${head}${sections.join('\n')}${first.html.slice(to)}`;
}
