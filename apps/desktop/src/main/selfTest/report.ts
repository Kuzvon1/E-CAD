/**
 * Ablauf des Selbsttests (ADR 0074) ohne Electron: Aufrufzeile, Reihenfolge der Prüfpunkte, Zeitgrenze, Ergebnis.
 */
import { resolve } from 'node:path';
import { SelfTestChecks, type SelfTestCheck, type SelfTestReport } from '@ecad/core/contracts';

const Flag = '--self-test=';

/** Ziel der Ergebnisdatei aus `--self-test=<Datei>`; `null` = normaler Start. Weitere Angaben gibt es nicht. */
export function parseSelfTestTarget(argv: readonly string[], cwd: string): string | null {
  const value = argv.find((arg) => arg.startsWith(Flag))?.slice(Flag.length);
  return value === undefined || value === '' ? null : resolve(cwd, value);
}

/** Jede Prüfung liefert eine kurze Angabe oder wirft. */
export type SelfTestProbes = Readonly<Record<SelfTestCheck, () => Promise<string>>>;

/** Pfade dieses Rechners gehören nicht in ein Ergebnis, das der Anwender weitergibt. */
function withoutPaths(text: string): string {
  return text
    .replace(/(?:file:\/\/\/|(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\)[^'"\n]*/g, '<Pfad>')
    .slice(0, 300);
}

async function limited(probe: () => Promise<string>, timeoutMs: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      probe(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Zeitüberschreitung'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function runSelfTest(
  probes: SelfTestProbes,
  version: string,
  timeoutMs = 20_000,
): Promise<SelfTestReport> {
  const checks: SelfTestReport['checks'][number][] = [];
  for (const check of SelfTestChecks) {
    const started = Date.now();
    let ok = true;
    let detail: string;
    try {
      detail = await limited(probes[check], timeoutMs);
    } catch (cause) {
      ok = false;
      detail = cause instanceof Error ? cause.message : String(cause);
    }
    checks.push({ check, ok, ms: Date.now() - started, detail: withoutPaths(detail) });
  }
  return {
    format: 'ecad-studio.self-test',
    version,
    ok: checks.every((entry) => entry.ok),
    checks,
  };
}
