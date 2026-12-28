import { describe, expect, it } from 'vitest';
import { isAllowedRequestUrl, isTrustedRendererUrl } from './trust';

const prod = {};
const dev = { devServerUrl: 'http://localhost:5173/' };

describe('isTrustedRendererUrl', () => {
  it('Produktion: nur app://ecad/index.html (Hash/Query egal)', () => {
    expect(isTrustedRendererUrl('app://ecad/index.html', prod)).toBe(true);
    expect(isTrustedRendererUrl('app://ecad/index.html#x?y=1', prod)).toBe(true);
    for (const url of [
      'app://ecad/manual.html',
      'app://ecad/INDEX.HTML',
      'app://fremd/index.html',
      'app://ecad:8/index.html',
      'file:///C:/app/out/renderer/index.html',
      'https://example.com/index.html',
      'not a url',
      '',
    ]) {
      expect(isTrustedRendererUrl(url, prod), url).toBe(false);
    }
  });
  it('Dev: nur der Origin des Dev-Servers', () => {
    expect(isTrustedRendererUrl('http://localhost:5173/index.html', dev)).toBe(true);
    expect(isTrustedRendererUrl('http://localhost:5174/', dev)).toBe(false);
    expect(isTrustedRendererUrl('app://ecad/index.html', dev)).toBe(false);
  });
});

describe('isAllowedRequestUrl', () => {
  it('erlaubt das eigene Schema und blockiert Datei und Netzwerk', () => {
    expect(isAllowedRequestUrl('app://ecad/assets/a.js')).toBe(true);
    expect(isAllowedRequestUrl('data:text/plain,hi')).toBe(true);
    expect(isAllowedRequestUrl('app://fremd/a.js')).toBe(false);
    expect(isAllowedRequestUrl('file:///C:/a.js')).toBe(false);
    expect(isAllowedRequestUrl('https://example.com/x')).toBe(false);
    expect(isAllowedRequestUrl('ws://localhost:5173/')).toBe(false);
  });
  it('erlaubt im Dev-Modus den Dev-Server inkl. WebSocket', () => {
    expect(
      isAllowedRequestUrl('http://localhost:5173/@vite/client', 'http://localhost:5173/'),
    ).toBe(true);
    expect(isAllowedRequestUrl('ws://localhost:5173/', 'http://localhost:5173/')).toBe(true);
    expect(isAllowedRequestUrl('http://localhost:9999/', 'http://localhost:5173/')).toBe(false);
  });
});
