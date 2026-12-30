/** Bilddateien und Prüfhelfer der M15-T8-E2E: selbst gezeichnetes Logo, nicht entschlüsselbares JPEG. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

const Shots = process.env['ECAD_E2E_SHOTS'] ?? '';

export async function shot(page: Page, name: string): Promise<void> {
  if (Shots === '') return;
  mkdirSync(Shots, { recursive: true });
  await page.screenshot({ path: join(Shots, `${name}.png`) });
}

async function canvasImage(
  page: Page,
  width: number,
  height: number,
  type: 'image/png' | 'image/jpeg',
): Promise<Buffer> {
  const url = await page.evaluate(
    ({ width, height, type }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('no canvas');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#1d4ed8';
      ctx.fillRect(0, 0, height, height);
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(height / 2, height / 2, height / 3, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = '#111827';
      ctx.font = `bold ${String(Math.round(height * 0.45))}px sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.fillText('MUSTER', height * 1.15, height / 2);
      return canvas.toDataURL(type, 0.9);
    },
    { width, height, type },
  );
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

/** Gültiges PNG als „Logo“. */
export async function logoFile(page: Page, width = 600, height = 200): Promise<string> {
  const file = join(mkdtempSync(join(tmpdir(), 'ecad-img-')), 'logo.png');
  writeFileSync(file, await canvasImage(page, width, height, 'image/png'));
  return file;
}

/**
 * JPEG, dessen Aufbau stimmt (der Leser in Main nimmt es an), dessen Huffman-Tabelle sich aber nicht aufbauen lässt:
 * drei Codes der Länge 1.
 */
export async function undecodableJpegFile(page: Page): Promise<string> {
  const bytes = await canvasImage(page, 64, 32, 'image/jpeg');
  const at = bytes.indexOf(Buffer.from([0xff, 0xc4]));
  if (at < 0) throw new Error('no huffman table');
  const counts = at + 5;
  const total = bytes.subarray(counts, counts + 16).reduce((a, b) => a + b, 0);
  bytes.fill(0, counts, counts + 16);
  bytes[counts] = 3;
  bytes[counts + 1] = total - 3;
  const file = join(mkdtempSync(join(tmpdir(), 'ecad-img-')), 'kaputt.jpg');
  writeFileSync(file, bytes);
  return file;
}

/** Bildobjekte einer gespeicherten Datei samt Größe ihrer Daten. */
export async function imagesOfFile(filePath: string) {
  const { createProjectStore } = await import('@ecad/db');
  const workDir = mkdtempSync(join(tmpdir(), 'ecad-st-'));
  const silent = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => silent,
  };
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const opened = await store.open(filePath);
  if (!opened.ok) throw new Error(`open failed: ${opened.error.code}`);
  const { session } = opened.value;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error('load failed');
  const objects = snapshot.value.pageObjects.filter((o) => o.kind === 'image');
  const hashes = [...new Set(objects.map((o) => o.image.hash))];
  const data = hashes.length === 0 ? null : await session.getImages(hashes);
  await session.close();
  return { objects, stored: data?.ok === true ? data.value.length : 0 };
}

/** Zahl der gespeicherten Bilder, die eine Vorlage der Datei nennt. */
export async function storedTemplateImages(filePath: string): Promise<number> {
  const { createProjectStore } = await import('@ecad/db');
  const { collectImageRefs } = await import('@ecad/core');
  const workDir = mkdtempSync(join(tmpdir(), 'ecad-st-'));
  const silent = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => silent,
  };
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const opened = await store.open(filePath);
  if (!opened.ok) throw new Error(`open failed: ${opened.error.code}`);
  const { session } = opened.value;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error('load failed');
  const hashes = collectImageRefs(snapshot.value).map((ref) => ref.hash);
  const data = hashes.length === 0 ? null : await session.getImages(hashes);
  await session.close();
  return data?.ok === true ? data.value.length : 0;
}
