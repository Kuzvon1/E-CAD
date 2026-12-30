/**
 * Was das Schema `app:` in der Sitzung des Druckfensters liefert (ADR 0092): das Dokument, die Schrift und die Bilder
 * des laufenden Auftrags, sonst nichts. Ohne Electron, damit testbar.
 */
import { ImageLimits, type ImageBytesProvider } from '@ecad/core/contracts';
import { PrintContentSecurityPolicy } from '@ecad/render/svg';
import { AppHost, AppIndexUrl, AppScheme } from '../protocol/appUrls';

export const PrintDocumentUrl = AppIndexUrl;
const Base = `${AppScheme}://${AppHost}/`;
const FontUrl = `${Base}font.ttf`;
const ImagePrefix = `${Base}image/`;
const HashPattern = new RegExp(ImageLimits.hashPattern);

/** Was gerade gedruckt wird. */
export interface PrintContent {
  readonly html: string;
  readonly font: Uint8Array;
  readonly images: ImageBytesProvider;
}

/** `null` = gesperrt (auch für `webRequest`). */
export function printFile(
  content: PrintContent | null,
  url: string,
): { readonly type: string; readonly body: Uint8Array | string } | null {
  if (content === null) return null;
  if (url === PrintDocumentUrl) return { type: 'text/html; charset=utf-8', body: content.html };
  if (url === FontUrl) return { type: 'font/ttf', body: content.font };
  if (!url.startsWith(ImagePrefix)) return null;
  const hash = url.slice(ImagePrefix.length);
  const bytes = HashPattern.test(hash) ? content.images(hash) : null;
  if (bytes === null) return null;
  return { type: bytes[0] === 0x89 ? 'image/png' : 'image/jpeg', body: bytes };
}

export function printResponse(
  content: PrintContent | null,
  request: { readonly method: string; readonly url: string },
): Response {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const file = printFile(content, request.url);
  if (file === null) return new Response(null, { status: 404 });
  return new Response(typeof file.body === 'string' ? file.body : new Uint8Array(file.body), {
    headers: {
      'content-type': file.type,
      'content-security-policy': PrintContentSecurityPolicy,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    },
  });
}
