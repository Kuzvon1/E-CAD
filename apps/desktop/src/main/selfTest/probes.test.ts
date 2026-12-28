import { describe, expect, it, vi } from 'vitest';
import { createSelfTestProbes, type SelfTestDeps } from './probes';

function manualProbe(files: readonly string[], found: { headings: number; length: number }) {
  const loadURL = vi.fn(() => Promise.resolve());
  const deps = {
    files: new Map(files.map((path) => [path, path])),
    window: { loadURL, webContents: { executeJavaScript: () => Promise.resolve(found) } },
  } as unknown as SelfTestDeps;
  return { probe: createSelfTestProbes(deps).manual, loadURL };
}

describe('Selbsttest: manual', () => {
  it('ist in Ordnung, solange die Seite nicht im Paket liegt', async () => {
    const { probe, loadURL } = manualProbe([], { headings: 0, length: 0 });
    await expect(probe()).resolves.toContain('nicht enthalten');
    expect(loadURL).not.toHaveBeenCalled();
  });

  it('lädt die Seite aus dem Paket und prüft ihren Inhalt', async () => {
    const { probe, loadURL } = manualProbe(['/manual.html'], { headings: 3, length: 4000 });
    await expect(probe()).resolves.toContain('3 Überschriften');
    expect(loadURL).toHaveBeenCalledWith('app://ecad/manual.html');
  });

  it.each([
    { headings: 0, length: 4000 },
    { headings: 1, length: 20 },
  ])('scheitert bei einer Seite ohne Inhalt (%o)', async (found) => {
    const { probe } = manualProbe(['/manual.html'], found);
    await expect(probe()).rejects.toThrow('Handbuch ohne Inhalt');
  });
});
