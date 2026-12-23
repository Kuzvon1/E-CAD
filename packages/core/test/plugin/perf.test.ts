import { describe, expect, it } from 'vitest';
import {
  applyChangeSet,
  createDocumentEditor,
  createDocumentState,
  queryPluginRecords,
  type EntityChange,
} from '../../src/index';
import { buildEmptySnapshot, createSequentialIdGenerator } from '../../src/test-support/index';
import { bestOfMs, must } from '../helpers';
import { pluginEdit } from './helpers';

const Count = 20_000;

describe('Leistung', () => {
  const generateId = createSequentialIdGenerator('plugin-perf');
  const ids = Array.from({ length: Count }, () => generateId());
  const changes: EntityChange[] = ids.map((id, i) => ({
    kind: 'device',
    id,
    before: null,
    after: {
      id,
      functionNodeId: null,
      locationNodeId: null,
      productCode: `K${String(i + 1)}`,
      description: '',
      properties: {},
    },
  }));
  const state = must(applyChangeSet(must(createDocumentState(buildEmptySnapshot())), { changes }));

  it('20 000 updateDevice mit neuem Kennzeichen in höchstens 1 s', () => {
    const operations = ids.map((id, i) => ({
      type: 'updateDevice',
      id,
      productCode: `Q${String(i + 1)}`,
      description: 'Motor',
    }));
    const ms = bestOfMs(
      5,
      () => {
        const editor = createDocumentEditor(state, { generateId });
        must(editor.execute(pluginEdit(operations).command));
      },
      1_000,
    );
    expect(ms).toBeLessThanOrEqual(1_000);
  }, 30_000);

  it('Abfrage von 20 000 Datensätzen in höchstens 1 s', () => {
    const ms = bestOfMs(
      5,
      () => {
        const result = queryPluginRecords(state, 'device', {
          offset: 0,
          limit: Count,
          revision: 0,
        });
        expect(result.records).toHaveLength(Count);
      },
      1_000,
    );
    expect(ms).toBeLessThanOrEqual(1_000);
  }, 30_000);
});
