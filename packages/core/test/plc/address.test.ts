import { describe, expect, it } from 'vitest';
import { PlcAddressStyles, type PlcSignalType } from '../../src/contracts/plc';
import { formatPlcAddress, parsePlcAddress } from '../../src/plc/address';

const cases: readonly (readonly [PlcSignalType, number, number | null, string, string, string])[] =
  [
    ['digitalInput', 0, 0, 'E0.0', 'I0.0', '%IX0.0'],
    ['digitalOutput', 0, 7, 'A0.7', 'Q0.7', '%QX0.7'],
    ['analogInput', 64, null, 'EW64', 'IW64', '%IW64'],
    ['analogOutput', 65_534, null, 'AW65534', 'QW65534', '%QW65534'],
    ['digitalOutput', 65_535, 7, 'A65535.7', 'Q65535.7', '%QX65535.7'],
  ];

describe('formatPlcAddress / parsePlcAddress', () => {
  it.each(cases)('%s %d.%s', (signalType, byte, bit, german, international, iec) => {
    const address = { byte, bit };
    const texts = { german, international, iec };
    for (const style of PlcAddressStyles) {
      expect(formatPlcAddress(signalType, address, style)).toBe(texts[style]);
      expect(parsePlcAddress(texts[style])).toEqual({
        ok: true,
        value: {
          area: signalType.endsWith('Input') ? 'input' : 'output',
          bits: bit === null ? 16 : 1,
          address,
        },
      });
    }
  });

  it('ohne Adresse leer', () => {
    expect(formatPlcAddress('digitalInput', null, 'german')).toBe('');
  });

  it('ignoriert Groß-/Kleinschreibung und Leerzeichen; %I0.0 gilt als %IX0.0', () => {
    expect(parsePlcAddress(' e 0 . 3 ')).toEqual(parsePlcAddress('E0.3'));
    expect(parsePlcAddress('%ix1.2')).toEqual(parsePlcAddress('I1.2'));
    expect(parsePlcAddress('%Q0.1')).toEqual(parsePlcAddress('%QX0.1'));
  });

  it.each([
    ['E0.8', 'bitRange'],
    ['%QX1.10', 'bitRange'],
    ['EW70000', 'byteRange'],
    // ein Wort belegt zwei Bytes
    ['EW65535', 'byteRange'],
    ['A65536.0', 'byteRange'],
    ['X1', 'syntax'],
    ['', 'syntax'],
    ['E0', 'syntax'],
    ['EW64.0', 'syntax'],
    ['%IW64.1', 'syntax'],
    ['%IX0', 'syntax'],
    ['%E0.0', 'syntax'],
    ['IX0.0', 'syntax'],
    ['E-1.0', 'syntax'],
  ])('Fehler %j → %s', (text, reason) => {
    const result = parsePlcAddress(text);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION_FAILED');
      expect(result.error.params).toEqual({ reason });
    }
  });
});
