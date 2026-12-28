/** Größe und Gestalt werden am Text geprüft (Review M11 K1); erlaubte große Aufrufe gehen weiter durch. */
import { validatePluginParams } from '@ecad/core';
import { PluginLimits, type PluginMethod } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import {
  checkMessageShape,
  peekRequest,
  SandboxShapeLimits,
  SandboxSmallMessageBytes,
  validatePluginSandboxMessage,
} from './sandboxMessage';

const request = (method: PluginMethod, params: unknown): string =>
  JSON.stringify({ type: 'request', id: 1, method, params });

/** Durch Main wie aus der Sandbox, dann die Auswertung wie im Renderer. */
function accepted(method: PluginMethod, params: unknown): void {
  const raw = request(method, params);
  expect(raw.length).toBeLessThanOrEqual(PluginLimits.maxMessageBytes);
  const checked = validatePluginSandboxMessage(raw);
  expect(checked.ok ? '' : checked.error.detail).toBe('');
  if (checked.ok && checked.value.type === 'request') {
    expect(validatePluginParams(method, checked.value.params).ok).toBe(true);
  }
}

const count = PluginLimits.maxOperationsPerEdit;
const id = (i: number): string => `0190aaaa-bbbb-7ccc-8ddd-${String(i).padStart(12, '0')}`;

describe('erlaubte große Aufrufe', () => {
  it('20 000 Operationen updateDevice mit Eigenschaften', () => {
    accepted('document.edit', {
      label: 'Texte',
      operations: Array.from({ length: count }, (_, i) => ({
        type: 'updateDevice',
        id: id(i),
        description: `Funktionstext ${String(i)}`,
        properties: { technicalData: '24 V' },
      })),
    });
  });

  it('20 000 Operationen createText (die meisten Felder je Operation)', () => {
    accepted('document.edit', {
      label: 'Texte',
      operations: Array.from({ length: count }, (_, i) => ({
        type: 'createText',
        pageId: id(1),
        position: { x: i, y: i },
        content: 'x',
        height: 250,
      })),
    });
  });

  it('20 000 Kennungen löschen', () => {
    accepted('document.edit', {
      label: 'Löschen',
      operations: [{ type: 'deleteObjects', ids: Array.from({ length: count }, (_, i) => id(i)) }],
    });
  });

  it('Tabelle mit 20 000 Zeilen zu 50 Spalten', () => {
    accepted('ui.showTable', {
      table: {
        title: 't',
        columns: Array.from({ length: 50 }, (_, i) => `c${String(i)}`),
        rows: Array.from({ length: PluginLimits.maxTableRows }, () => ({
          // Leere Zellen: Mehr passt bei 4 MB je Nachricht nicht in 1 Mio. Zellen.
          cells: Array<string>(50).fill(''),
        })),
      },
    });
  });
});

describe('Ablehnung vor dem Parsen', () => {
  const edit = (params: string): string =>
    `{"type":"request","id":1,"method":"document.edit","params":${params}}`;
  const many = (item: string, times: number): string =>
    `[${Array<string>(times).fill(item).join(',')}]`;

  it.each([
    ['1,3 Mio. leere Listen', edit(many('[]', 1_300_000)), 'too many containers'],
    ['zu viele Werte', edit(many('1', SandboxShapeLimits.values + 2)), 'too many values'],
    [
      'ein Objekt mit sehr vielen Feldern',
      edit(`{${Array.from({ length: 2_000 }, (_, i) => `"k${String(i)}":1`).join(',')}}`),
      'too many fields',
    ],
    [
      'sehr viele verschiedene Feldnamen',
      edit(
        many('x', 1).replace(
          'x',
          Array.from(
            { length: 20 },
            (_, o) =>
              `{${Array.from({ length: 100 }, (_, i) => `"k${String(o * 100 + i)}":1`).join(',')}}`,
          ).join(','),
        ),
      ),
      'too many field names',
    ],
    ['zu tief', edit(`${'['.repeat(100_000)}${']'.repeat(100_000)}`), 'too deeply nested'],
    ['offene Zeichenkette', edit('"abc'), 'not JSON'],
  ])('%s', (_name, raw, detail) => {
    expect(checkMessageShape(raw)).toBe(detail);
    expect(validatePluginSandboxMessage(raw).ok).toBe(false);
  });

  it('Klammern, Kommas und Doppelpunkte in Zeichenketten zählen nicht', () => {
    const text = `${'[{,:'.repeat(200_000)}\\"\\`;
    expect(checkMessageShape(JSON.stringify({ type: 'log', text }))).toBeNull();
  });

  it('groß dürfen nur Anfragen mit festem Kopf und großer Methode sein', () => {
    const long = 'x'.repeat(SandboxSmallMessageBytes);
    for (const raw of [
      JSON.stringify({ type: 'log', text: long }),
      request('ui.showMessage', { text: long }),
      request('document.query', { kind: long }),
      JSON.stringify({ id: 1, type: 'request', method: 'document.edit', params: long }),
    ]) {
      expect(validatePluginSandboxMessage(raw).ok).toBe(false);
    }
    expect(validatePluginSandboxMessage(request('document.edit', long)).ok).toBe(true);
  });

  it('doppelte Felder ändern die vorab geprüfte Methode nicht', () => {
    const raw =
      '{"type":"request","id":1,"method":"ui.showMessage","params":null,"method":"document.edit"}';
    expect(peekRequest(raw)?.method).toBe('ui.showMessage');
    expect(validatePluginSandboxMessage(raw).ok).toBe(false);
  });
});
