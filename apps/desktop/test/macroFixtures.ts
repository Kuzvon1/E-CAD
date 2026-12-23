/** Makros und Ablage für die Tests der Makrobibliothek; Inhalt ist die Fixture `motorabgang` aus core. */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Macro, MacroFile } from '@ecad/core/contracts';
import fixtureText from '../../../packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json?raw';
import { createLogger, createMemorySink } from '../src/main/logging/logger';
import { createMacroStore, macroFileSuffix } from '../src/main/macros/macroStore';
import { serializeMacro } from '../src/main/macros/serialize';
import { createInlineIoClient } from './fakes/inlineIoClient';

export const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'test' });

/** Die Fixture (Motorabgang: Geräte, Leitungen, Kabel, Artikel, drei Wertesätze) mit neuer ID. */
export function macro(patch: Partial<Macro> = {}): Macro {
  const file = JSON.parse(fixtureText) as MacroFile;
  return { ...file.macro, id: randomUUID(), ...patch };
}

export function bytesOf(value: Macro): Buffer {
  const bytes = serializeMacro(value);
  if (bytes === null) throw new Error('not serializable');
  return bytes;
}

export function library() {
  const root = mkdtempSync(join(tmpdir(), 'ecad-macros-'));
  const dir = join(root, 'macros');
  const io = createInlineIoClient();
  const trashDir = join(root, 'trash');
  const trashed: string[] = [];
  const trash = async (path: string): Promise<void> => {
    trashed.push(path);
    await rm(path);
  };
  const store = createMacroStore({ dir, io, trash, logger });
  const put = (name: string, content: Buffer | string): string => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), content);
    return join(dir, name);
  };
  const putMacro = (value: Macro, name = `${value.id}${macroFileSuffix}`): string =>
    put(name, bytesOf(value));
  return { root, dir, trashDir, io, store, trashed, put, putMacro };
}
