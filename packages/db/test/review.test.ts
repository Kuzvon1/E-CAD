import { describe, expect, it } from 'vitest';
import { CorruptRowError, rowToProjectSymbol } from '../src/documentMapping';

const definition = { key: 'custom.symbol', revision: 1 };
const row = (symbolKey: string) => ({
  id: '00000000-0000-4000-8000-000000000001',
  library_id: 'project',
  symbol_key: symbolKey,
  library_version: '',
  connection_grid: 250,
  definition: JSON.stringify(definition),
});

describe('rowToProjectSymbol (N4)', () => {
  it('liest Zeilen, deren symbol_key zur Definition passt', () => {
    expect(rowToProjectSymbol(row('custom.symbol')).definition.key).toBe('custom.symbol');
  });

  it('lehnt abweichenden symbol_key als beschädigte Zeile ab', () => {
    expect(() => rowToProjectSymbol(row('custom.other'))).toThrow(CorruptRowError);
  });
});
