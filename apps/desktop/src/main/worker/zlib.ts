import { deflateRawSync, deflateSync, inflateRawSync } from 'node:zlib';
import type { DeflateFunction, InflateRawFunction } from '@ecad/core/contracts';

/** Kompression für die Formate (Worker). Feste Stufe: gleiche Eingabe → gleiche Bytes (ADR 0033). */
export const reportDeflate: DeflateFunction = (d) => new Uint8Array(deflateSync(d, { level: 6 }));

/** Rohstrom ohne zlib-Kopf für ZIP (XLSX). */
export const zipDeflateRaw: DeflateFunction = (d) =>
  new Uint8Array(deflateRawSync(d, { level: 6 }));

/**
 * Entpacken eines Deflate-Rohstroms mit Obergrenze. `zlib` wirft bei Überschreitung von `maxOutputLength`
 * (ERR_BUFFER_TOO_LARGE); io fängt das und meldet `VALIDATION_FAILED` (Zip-Bomben, ADR 0037).
 */
export const boundedInflateRaw: InflateRawFunction = (data, maxOutputLength) =>
  new Uint8Array(inflateRawSync(data, { maxOutputLength }));
