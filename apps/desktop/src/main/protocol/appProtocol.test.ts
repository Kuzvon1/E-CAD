import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createAppProtocolHandler,
  listAppFiles,
  RendererContentSecurityPolicy,
  resolveAppRequest,
} from './appProtocol';

const root = mkdtempSync(join(tmpdir(), 'ecad-app-'));
const renderer = join(root, 'renderer');
mkdirSync(join(renderer, 'assets'), { recursive: true });
writeFileSync(join(renderer, 'index.html'), '<!doctype html>');
writeFileSync(join(renderer, 'assets', 'a.js'), 'x');
writeFileSync(join(root, 'secret.txt'), 'geheim');
const files = listAppFiles(renderer);
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('app://', () => {
  it('liefert nur gelistete Dateien, mit Typ', () => {
    expect([...files.keys()].sort()).toEqual(['/assets/a.js', '/index.html']);
    expect(resolveAppRequest(files, 'GET', 'app://ecad/index.html#x?y')).toMatchObject({
      status: 200,
      contentType: 'text/html; charset=utf-8',
    });
    expect(resolveAppRequest(files, 'GET', 'app://ecad/assets/a.js')).toMatchObject({
      status: 200,
    });
  });

  it.each([
    'app://ecad/',
    'app://ecad/fehlt.js',
    'app://ecad/assets',
    'app://ecad/../secret.txt',
    'app://ecad/%2e%2e/secret.txt',
    'app://ecad/..%2fsecret.txt',
    'app://ecad/..%5csecret.txt',
    'app://ecad/assets%2fa.js',
    'app://ecad/assets\\..\\..\\secret.txt',
    'app://fremd/index.html',
    'app://ecad:8/index.html',
    'app://wer@ecad/index.html',
    'file:///index.html',
    'kein url',
  ])('404: %s', (url) => {
    expect(resolveAppRequest(files, 'GET', url)).toEqual({ status: 404 });
  });

  it('nur GET', () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) {
      expect(resolveAppRequest(files, method, 'app://ecad/index.html')).toEqual({ status: 405 });
    }
  });

  it('setzt CSP und nosniff als Kopf', async () => {
    const handle = createAppProtocolHandler(files);
    const response = await handle({ method: 'GET', url: 'app://ecad/assets/a.js' });
    expect(await response.text()).toBe('x');
    expect(response.headers.get('content-security-policy')).toBe(RendererContentSecurityPolicy);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await handle({ method: 'POST', url: 'app://ecad/index.html' })).status).toBe(405);
  });

  it('CSP: wortgleich zur Meta-Angabe, dazu frame-ancestors', () => {
    const html = readFileSync(join(import.meta.dirname, '../../renderer/index.html'), 'utf8');
    const meta = /Content-Security-Policy"\s+content="([^"]*)"/.exec(html)?.[1];
    expect(RendererContentSecurityPolicy).toBe(`${meta ?? ''}; frame-ancestors 'none'`);
  });
});
