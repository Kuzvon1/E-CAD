/**
 * `parsePdf` für PDF mit und ohne Sprünge: Mit Sprüngen haben die Dateien Objektströme und einen Querverweisstrom
 * statt der Tabelle (ADR 0093).
 */
import type { ParsedPdf } from '../../../packages/io/test/helpers';
import { readPdf } from '../../../packages/io/test/pdfReader';

export function parsePdf(bytes: Uint8Array): ParsedPdf {
  const read = readPdf(bytes);
  return {
    header: '%PDF-1.7\n',
    startxref: 0,
    trailer: read.trailer,
    objects: new Map([...read.objects].map(([id, object]) => [id, { ...object, offset: 0 }])),
  };
}
