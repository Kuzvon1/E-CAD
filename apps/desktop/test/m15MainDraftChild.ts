/**
 * Eigener Prozess für m15MainData: speichert Zwischenstände der Werkstatt, bis er hart beendet wird. Aufruf:
 * `node child.mjs <macroDir> <makro.ecadmacro.json>`.
 */
import { readFileSync } from 'node:fs';
import type { Macro } from '@ecad/core/contracts';
import { createMacroDraftStore } from '../src/main/macros/draftStore';
import { createInlineIoClient } from './fakes/inlineIoClient';

declare const process: { argv: string[]; stdout: { write(text: string): void } };

const quiet = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
};

async function main(): Promise<void> {
  const [, , macroDir = '', file = ''] = process.argv;
  const { macro } = JSON.parse(readFileSync(file, 'utf8')) as { macro: Macro };
  const drafts = createMacroDraftStore({ macroDir, io: createInlineIoClient(), logger: quiet });
  for (let i = 1; i <= 100_000; i++) {
    const saved = await drafts.save({
      macro: { ...macro, name: `Stand ${String(i)}` },
      baseChecksum: 'a'.repeat(64),
      savedAt: new Date().toISOString(),
    });
    if (!saved.ok) throw new Error(saved.error.code);
    process.stdout.write(`${String(i)}\n`);
  }
}

void main();
