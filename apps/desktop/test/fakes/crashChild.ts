/**
 * Eigener Prozess für m12recoveryKill: öffnet ein Projekt und ändert es, bis er hart beendet wird. Jede bestätigte
 * Änderung wird gemeldet. Aufruf: `node crashChild.mjs <workDir> <projekt.ecad>`.
 */
import type { Page } from '@ecad/core/contracts';
import { createProjectStore } from '@ecad/db';

declare const process: {
  argv: string[];
  stdout: { write(text: string): void };
};

const quiet = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
};

async function main(): Promise<void> {
  const [, , workDir = '', file = ''] = process.argv;
  const store = createProjectStore({ workDir, appVersion: '0', logger: quiet });
  const opened = await store.open(file);
  if (!opened.ok) throw new Error(opened.error.code);
  const session = opened.value.session;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error(snapshot.error.code);
  const first = snapshot.value.pages[0];
  if (first === undefined) throw new Error('no page');
  let page: Page = first;
  for (let i = 1; i <= 100_000; i++) {
    // Zwei Änderungen in einem Satz: nach dem Absturz müssen beide oder keine da sein.
    const after = { ...page, title: `t${String(i)}` };
    const property = { key: `k${String(i)}`, value: String(i) };
    const applied = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: {
        changes: [
          { kind: 'page', id: page.id, before: page, after },
          { kind: 'property', id: property.key, before: null, after: property },
        ],
      },
    });
    if (!applied.ok) throw new Error(applied.error.code);
    page = after;
    process.stdout.write(`${String(i)}\n`);
    await new Promise((done) => setTimeout(done, 1));
  }
}

void main();
