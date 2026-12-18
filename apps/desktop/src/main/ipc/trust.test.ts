import { describe, expect, it } from 'vitest';
import { isAllowedRequestUrl, isTrustedRendererUrl } from './trust';

const prod = { rendererFileUrl: 'file:///C:/app/out/renderer/index.html' };
const dev = { rendererFileUrl: prod.rendererFileUrl, devServerUrl: 'http://localhost:5173/' };

describe('isTrustedRendererUrl', () => {
  it('Produktion: nur die eigene index.html (Hash/Query egal)', () => {
    expect(isTrustedRendererUrl('file:///C:/app/out/renderer/index.html', prod)).toBe(true);
    expect(isTrustedRendererUrl('file:///C:/app/out/renderer/index.html#x?y=1', prod)).toBe(true);
    expect(isTrustedRendererUrl('file:///C:/evil/index.html', prod)).toBe(false);
    expect(isTrustedRendererUrl('https://example.com/', prod)).toBe(false);
    expect(isTrustedRendererUrl('not a url', prod)).toBe(false);
    expect(isTrustedRendererUrl('', prod)).toBe(false);
  });
  it('Dev: nur der Origin des Dev-Servers', () => {
    expect(isTrustedRendererUrl('http://localhost:5173/index.html', dev)).toBe(true);
    expect(isTrustedRendererUrl('http://localhost:5174/', dev)).toBe(false);
    expect(isTrustedRendererUrl('file:///C:/app/out/renderer/index.html', dev)).toBe(false);
  });
});

describe('isAllowedRequestUrl', () => {
  it('erlaubt lokale Schemata und blockiert Netzwerk', () => {
    expect(isAllowedRequestUrl('file:///C:/a.js')).toBe(true);
    expect(isAllowedRequestUrl('data:text/plain,hi')).toBe(true);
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
