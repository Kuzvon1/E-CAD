import { describe, expect, it } from 'vitest';
import { PlcLimits } from '../../src/contracts/plc';
import { validatePlcExchange } from '../../src/plc/exchangeValidate';
import { PlcModulePresets } from '../../src/plc/presets';

describe('PlcModulePresets', () => {
  it('Kanalzahlen je Vorlage', () => {
    expect(PlcModulePresets.map((p) => [p.key, p.channels.length])).toEqual([
      ['cpu', 0],
      ['di8', 8],
      ['di16', 16],
      ['do8', 8],
      ['do16', 16],
      ['relay8', 8],
      ['relayCo4', 4],
      ['ai2Current', 2],
      ['ai4Current', 4],
      ['ai2Voltage', 2],
      ['ai4Voltage', 4],
      ['ao2Current', 2],
      ['ao2Voltage', 2],
    ]);
  });

  it('Texte, Anschlüsse und Signal der Beispielkarten', () => {
    const byKey = new Map(PlcModulePresets.map((p) => [p.key, p]));
    expect(byKey.get('di8')?.typeLabel).toBe('Digitaleingabe 8 × 24 V DC');
    expect(byKey.get('do8')?.typeLabel).toBe('Digitalausgabe 8 × 24 V DC');
    expect(byKey.get('ai2Current')?.typeLabel).toBe('Analogeingabe 2 × 4–20 mA');
    expect(byKey.get('ai2Current')?.channels[1]).toEqual({
      name: '1',
      signalType: 'analogInput',
      address: null,
      tagName: '',
      comment: '',
      signal: '4–20 mA',
      terminals: ['2+', '2-'],
    });
    expect(byKey.get('relay8')?.channels[7]?.terminals).toEqual(['83', '84']);
    expect(byKey.get('relayCo4')?.channels[3]?.terminals).toEqual(['42', '41', '44']);
  });

  it('jede Vorlage ist eine gültige Baugruppe', () => {
    const model = {
      stations: [
        {
          name: 'S',
          controller: null,
          modules: PlcModulePresets.map((p, i) => ({
            designation: { functionCodes: [], locationCodes: [], productCode: `A${String(i)}` },
            typeLabel: p.typeLabel,
            rack: 0,
            slot: i,
            channels: p.channels,
          })),
        },
      ],
    };
    expect(validatePlcExchange(model).ok).toBe(true);
    for (const p of PlcModulePresets) {
      expect(p.labelKey).toBe(`plc.presets.${p.key}`);
      expect(p.channels.length).toBeLessThanOrEqual(PlcLimits.maxChannelsPerModule);
    }
  });
});
