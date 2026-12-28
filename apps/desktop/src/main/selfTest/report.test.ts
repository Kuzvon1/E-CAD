import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SelfTestChecks } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { ExpectedFuses, FuseSentinel, parseFuseWire, readFuseWire, wrongFuses } from './fuses';
import { parseSelfTestTarget, runSelfTest, type SelfTestProbes } from './report';

const probes = (override: Partial<SelfTestProbes> = {}): SelfTestProbes => ({
  ...(Object.fromEntries(
    SelfTestChecks.map((check) => [check, () => Promise.resolve(check)]),
  ) as unknown as SelfTestProbes),
  ...override,
});

describe('Selbsttest', () => {
  it('liest nur das Ziel der Ergebnisdatei', () => {
    expect(parseSelfTestTarget(['app.exe', '--self-test=r.json'], '/x')).toBe(
      resolve('/x', 'r.json'),
    );
    expect(parseSelfTestTarget(['app.exe'], '/x')).toBeNull();
    expect(parseSelfTestTarget(['app.exe', '--self-test='], '/x')).toBeNull();
    expect(parseSelfTestTarget(['app.exe', '--self-test'], '/x')).toBeNull();
  });

  it('prüft alle Punkte in fester Reihenfolge', async () => {
    const report = await runSelfTest(probes(), '1.2.3');
    expect(report).toMatchObject({ format: 'ecad-studio.self-test', version: '1.2.3', ok: true });
    expect(report.checks.map((c) => c.check)).toEqual([...SelfTestChecks]);
  });

  it('ein Fehler oder eine Zeitüberschreitung ergibt ok=false, ohne Pfade', async () => {
    const report = await runSelfTest(
      probes({
        fuses: () => Promise.reject(new Error("ENOENT: open 'C:\\Users\\Person\\x.exe'")),
        pdf: () => new Promise<string>(() => undefined),
      }),
      '1',
      20,
    );
    expect(report.ok).toBe(false);
    expect(report.checks.filter((c) => !c.ok).map((c) => c.check)).toEqual(['fuses', 'pdf']);
    expect(report.checks[1]?.detail).toBe("ENOENT: open '<Pfad>'");
    expect(report.checks.at(-1)?.ok).toBe(true);
  });
});

describe('Fuses', () => {
  const good = ExpectedFuses.map(([, on]) => (on ? '1' : '0')).join('') + '1';
  const binary = (wire: string): Buffer =>
    Buffer.concat([
      Buffer.from(`xx${FuseSentinel}`, 'latin1'),
      Buffer.from([1, wire.length]),
      Buffer.from(`${wire}yy`, 'latin1'),
    ]);

  it('liest die Zeichen nach dem Kennwort', async () => {
    expect(parseFuseWire(binary(good))).toBe(good);
    expect(parseFuseWire(Buffer.from('nichts'))).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), 'ecad-fuse-'));
    // Kennwort über der Grenze des ersten Blocks.
    const file = join(dir, 'f.bin');
    writeFileSync(file, Buffer.concat([Buffer.alloc(4 * 1024 * 1024 - 20), binary(good)]));
    expect(await readFuseWire(file)).toBe(good);
    rmSync(dir, { recursive: true, force: true });
  });

  it('nennt abweichende Fuses', () => {
    expect(wrongFuses(good)).toEqual([]);
    expect(wrongFuses(`1${good.slice(1)}`)).toEqual(['runAsNode']);
    expect(wrongFuses('')).toHaveLength(ExpectedFuses.length);
  });
});
