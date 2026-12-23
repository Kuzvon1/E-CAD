/** Zielprojekt wie `targetProject` der Kerntests: eine leere Seite und die Ausgangsbaugruppe -A1. */
import {
  createDocumentEditor,
  createDocumentState,
  createPage,
  plcCommandFactories,
} from '@ecad/core';
import type { DocumentState } from '@ecad/core/contracts';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';

export function targetProject(): DocumentState {
  const created = createDocumentState(buildEmptySnapshot());
  if (!created.ok) throw new Error('state');
  const editor = createDocumentEditor(created.value, {
    generateId: createSequentialIdGenerator('target'),
    now: () => 0,
  });
  for (const command of [
    createPage({ title: 'Ziel', kind: 'schematic' }),
    plcCommandFactories.createModule({
      device: { functionNodeId: null, locationNodeId: null, productCode: 'A1' },
      stationId: null,
      rack: 0,
      slot: 1,
      typeLabel: 'Digitalausgabe',
      channels: Array.from({ length: 4 }, (_, i) => ({
        name: `DO${String(i)}`,
        signalType: 'digitalOutput' as const,
        address: { byte: 0, bit: i },
        tagName: '',
        comment: '',
        signal: '',
        terminals: [`Q${String(i)}`],
      })),
    }),
  ]) {
    if (!editor.execute(command).ok) throw new Error('command');
  }
  return editor.getState();
}
