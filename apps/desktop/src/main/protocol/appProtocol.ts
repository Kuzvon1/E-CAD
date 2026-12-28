/**
 * Liefert die gebaute Oberfläche unter `app://ecad/` aus (ADR 0072). Ausgeliefert wird nur, was beim Start in der
 * Dateiliste stand; aus der Anfrage wird nie ein Pfad zusammengesetzt. Ohne Electron, damit testbar.
 */
import { readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { isAppUrl } from './appUrls';

/** Wortgleich zur Meta-Angabe in `renderer/index.html`, dazu `frame-ancestors` (wirkt nur im Kopf). */
export const RendererContentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const ContentTypes: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};

/** URL-Pfad (`/assets/x.js`) → Datei. */
export type AppFileList = ReadonlyMap<string, string>;

/** Liest einmal alle Dateien unter `root` (auch aus dem Archiv). */
export function listAppFiles(root: string): AppFileList {
  const files = new Map<string, string>();
  const walk = (dir: string, prefix: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
      else files.set(new URL(`${prefix}${name}`, 'file:///').pathname, full);
    }
  };
  walk(root, '/');
  return files;
}

export type AppRequestResult =
  | { readonly status: 200; readonly file: string; readonly contentType: string }
  | { readonly status: 404 | 405 };

export function resolveAppRequest(
  files: AppFileList,
  method: string,
  url: string,
): AppRequestResult {
  if (method !== 'GET') return { status: 405 };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { status: 404 };
  }
  const file = isAppUrl(parsed) ? files.get(parsed.pathname) : undefined;
  if (file === undefined) return { status: 404 };
  const contentType = ContentTypes[extname(file).toLowerCase()] ?? 'application/octet-stream';
  return { status: 200, file, contentType };
}

export function createAppProtocolHandler(
  files: AppFileList,
  read: (path: string) => Promise<Uint8Array> = readFile,
): (request: { readonly method: string; readonly url: string }) => Promise<Response> {
  return async (request) => {
    const result = resolveAppRequest(files, request.method, request.url);
    if (result.status !== 200) return new Response(null, { status: result.status });
    return new Response(new Uint8Array(await read(result.file)), {
      headers: {
        'content-type': result.contentType,
        'content-security-policy': RendererContentSecurityPolicy,
        'x-content-type-options': 'nosniff',
      },
    });
  };
}
