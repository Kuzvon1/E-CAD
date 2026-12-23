import { describe, expect, it } from 'vitest';
import { FunctionKinds } from '../../src/contracts/device';
import type { Device, DesignationSettings, FunctionKind } from '../../src/contracts/device';
import { DefaultDesignationSettings } from '../../src/contracts/device';
import type { DesignationStyle, EntityId, StructureNode } from '../../src/contracts/document';
import {
  FunctionDefinitions,
  designationKey,
  formatDeviceDesignation,
  naturalCompareDesignation,
  parseDeviceDesignation,
  proposeProductCode,
  validateProductCode,
} from '../../src/rules/index';
import fixtures from './fixtures/device-designations.json';

const nodes = new Map<EntityId, StructureNode>(
  fixtures.nodes.map((n) => [
    n.id,
    { ...n, aspect: n.aspect as 'function' | 'location', description: '', sortOrder: 0 },
  ]),
);

const dev = (
  productCode: string,
  functionNodeId: EntityId | null = null,
  locationNodeId: EntityId | null = null,
  id = `d-${productCode}-${functionNodeId ?? ''}-${locationNodeId ?? ''}`,
): Device => ({
  id,
  functionNodeId,
  locationNodeId,
  productCode,
  description: '',
  properties: {},
});

const settings = (over: Partial<DesignationSettings> = {}): DesignationSettings => ({
  ...DefaultDesignationSettings,
  ...over,
});

describe('FunctionDefinitions', () => {
  it('enthält jeden FunctionKind genau einmal mit passendem Schlüssel', () => {
    expect(Object.keys(FunctionDefinitions).sort()).toEqual([...FunctionKinds].sort());
    for (const k of FunctionKinds) {
      const d = FunctionDefinitions[k];
      expect(d.kind).toBe(k);
      expect(d.labelKey).toBe(`functions.${k}`);
    }
  });

  it('Kennbuchstaben: ein bzw. zwei Großbuchstaben', () => {
    for (const k of FunctionKinds) {
      const { singleLetter, twoLetter } = FunctionDefinitions[k].letterCodes;
      expect(singleLetter, k).toMatch(/^[A-Z]{1}$/);
      expect(twoLetter, k).toMatch(/^[A-Z]{2}$/);
    }
  });

  it('contactKind nur bei Kontakt, Handbetätigung, Sensorik oder Schutzkontakt', () => {
    const allowed = new Set(['contact', 'manualSwitch', 'sensor', 'protection']);
    for (const k of FunctionKinds) {
      const d = FunctionDefinitions[k];
      if (d.contactKind !== null) expect(allowed.has(d.category), k).toBe(true);
    }
    for (const k of FunctionKinds) {
      if (FunctionDefinitions[k].category === 'contact') {
        expect(FunctionDefinitions[k].contactKind, k).not.toBeNull();
        expect(FunctionDefinitions[k].isMainFunction, k).toBe(false);
      }
    }
  });

  it('Potenzial und Grafik verlangen kein Betriebsmittel, alle anderen schon', () => {
    const none: FunctionKind[] = [
      'earth',
      'protectiveEarth',
      'functionalEarth',
      'chassis',
      'shield',
      'graphic',
      // M11: Druckquelle, Entlüftung und Tankanschluss
      'fluidPort',
    ];
    for (const k of FunctionKinds) {
      expect(FunctionDefinitions[k].requiresDevice, k).toBe(!none.includes(k));
      if (none.includes(k)) expect(FunctionDefinitions[k].isMainFunction, k).toBe(false);
    }
  });

  it('Spulen sind Hauptfunktion, Schließer-Kontakte nicht; Kennbuchstaben plausibel', () => {
    expect(FunctionDefinitions.contactorCoil.isMainFunction).toBe(true);
    expect(FunctionDefinitions.contactNO.isMainFunction).toBe(false);
    expect(FunctionDefinitions.contactNO.contactKind).toBe('NO');
    expect(FunctionDefinitions.relayCoil.letterCodes.singleLetter).toBe('K');
    expect(FunctionDefinitions.motor.letterCodes.singleLetter).toBe('M');
    expect(FunctionDefinitions.fuse.letterCodes.singleLetter).toBe('F');
    expect(FunctionDefinitions.terminal.letterCodes.singleLetter).toBe('X');
  });
});

describe('validateProductCode (Fixtures)', () => {
  for (const c of fixtures.productCodes) {
    it(JSON.stringify(c.code), () => {
      const r = validateProductCode(c.code);
      expect(r.ok).toBe(c.valid);
      if (r.ok) {
        expect(r.hint?.reason).toBe((c as { hint?: string | null }).hint ?? undefined);
        if (r.hint) expect(r.hint.messageKey).toBe(`rules.designation.${r.hint.reason}`);
      } else {
        expect(r.reason).toBe((c as { reason?: string }).reason);
        expect(r.messageKey).toBe(`rules.designation.${r.reason}`);
      }
    });
  }
});

describe('formatDeviceDesignation (Fixtures)', () => {
  it('hat mindestens 40 Fälle', () => {
    expect(fixtures.format.length).toBeGreaterThanOrEqual(40);
    expect(fixtures.parse.length).toBeGreaterThanOrEqual(10);
  });

  for (const c of fixtures.format) {
    it(c.name, () => {
      const device = dev(c.device.productCode, c.device.functionNodeId, c.device.locationNodeId);
      const text = formatDeviceDesignation(device, nodes, {
        style: c.style as DesignationStyle,
        mode: c.mode as 'full' | 'differing' | 'productOnly',
        relativeTo: c.relativeTo ?? undefined,
      });
      expect(text).toBe(c.expected);
    });
  }

  it('Standardmodus ist full', () => {
    expect(
      formatDeviceDesignation(dev('K1', 'f-a1', 'l-s1'), nodes, { style: 'repeatPrefix' }),
    ).toBe('=A1+S1-K1');
  });

  it('differing auf Seite =A1+S1 zeigt -K1, auf =A2+S1 zeigt =A1-K1', () => {
    const d = dev('K1', 'f-a1', 'l-s1');
    const on = (f: string, l: string): string =>
      formatDeviceDesignation(d, nodes, {
        style: 'repeatPrefix',
        mode: 'differing',
        relativeTo: { functionNodeId: f, locationNodeId: l },
      });
    expect(on('f-a1', 'l-s1')).toBe('-K1');
    expect(on('f-a2', 'l-s1')).toBe('=A1-K1');
  });

  it('parse(format(x)) = x für alle gültigen vollständigen Kennzeichen', () => {
    let checked = 0;
    for (const c of fixtures.format) {
      if (c.mode !== 'full' || c.device.productCode === '') continue;
      const style = c.style as DesignationStyle;
      const text = formatDeviceDesignation(
        dev(c.device.productCode, c.device.functionNodeId, c.device.locationNodeId),
        nodes,
        { style },
      );
      const r = parseDeviceDesignation(text, style);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      const chain = (id: EntityId | null): string[] => {
        const out: string[] = [];
        for (let cur = id; cur !== null; cur = nodes.get(cur)?.parentId ?? null) {
          out.unshift(nodes.get(cur)?.code ?? '');
        }
        return out;
      };
      expect(r.value.functionCodes).toEqual(chain(c.device.functionNodeId));
      expect(r.value.locationCodes).toEqual(chain(c.device.locationNodeId));
      expect(r.value.productCode).toBe(c.device.productCode);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  });
});

describe('parseDeviceDesignation (Fixtures)', () => {
  for (const c of fixtures.parse) {
    it(`${JSON.stringify(c.text)} (${c.style})`, () => {
      const r = parseDeviceDesignation(c.text, c.style as DesignationStyle);
      if ('ok' in c) {
        expect(r).toEqual({ ok: true, value: c.ok });
      } else {
        expect(r.ok).toBe(false);
        if (!r.ok) {
          expect(r.error.code).toBe('VALIDATION_FAILED');
          expect(r.error.params?.['reason']).toBe((c as { fail: string }).fail);
          expect(r.error.messageKey).toBe(`rules.designation.${(c as { fail: string }).fail}`);
        }
      }
    });
  }
});

describe('proposeProductCode', () => {
  const req = (over: Record<string, unknown> = {}): Parameters<typeof proposeProductCode>[1] => ({
    functionKind: 'contactorCoil',
    functionNodeId: 'f-a1',
    locationNodeId: 'l-s1',
    letterCode: 'K',
    ...over,
  });

  it('beginnt bei 1', () => {
    expect(proposeProductCode([], req(), settings())).toBe('K1');
  });

  it('fillGaps füllt Lücken (K1, K3 -> K2)', () => {
    const ds = [dev('K1', 'f-a1', 'l-s1'), dev('K3', 'f-a1', 'l-s1')];
    expect(proposeProductCode(ds, req(), settings())).toBe('K2');
  });

  it('increment nimmt höchste + 1 (K1, K3 -> K4)', () => {
    const ds = [dev('K1', 'f-a1', 'l-s1'), dev('K3', 'f-a1', 'l-s1')];
    expect(proposeProductCode(ds, req(), settings({ numbering: 'increment' }))).toBe('K4');
  });

  it('Zählbereich structure: andere Struktur zählt nicht', () => {
    const ds = [dev('K1', 'f-a2', 'l-s1'), dev('K2', 'f-a1', 'l-s2')];
    expect(proposeProductCode(ds, req(), settings())).toBe('K1');
  });

  it('Zählbereich project: alle Strukturen zählen', () => {
    const ds = [dev('K1', 'f-a2', 'l-s1'), dev('K2', 'f-a1', 'l-s2')];
    expect(proposeProductCode(ds, req(), settings({ numberingScope: 'project' }))).toBe('K3');
  });

  it('reserved: fünf Vergaben in Folge ergeben K1..K5', () => {
    const reserved = new Set<string>();
    const out: string[] = [];
    for (let i = 0; i < 5; i++) {
      const code = proposeProductCode([], req(), settings(), reserved);
      out.push(code);
      reserved.add(designationKey('f-a1', 'l-s1', code));
    }
    expect(out).toEqual(['K1', 'K2', 'K3', 'K4', 'K5']);
  });

  it('reserved mit increment und project, Kombination mit vorhandenen Geräten', () => {
    const ds = [dev('K1', 'f-a1', 'l-s1')];
    const reserved = new Set([designationKey('f-a2', null, 'K2')]);
    expect(proposeProductCode(ds, req(), settings({ numberingScope: 'project' }), reserved)).toBe(
      'K3',
    );
    expect(proposeProductCode(ds, req(), settings(), reserved)).toBe('K2');
  });

  it('zweistelliges Schema liefert KF1 aus der Funktionstabelle', () => {
    const r = req({ functionKind: 'relayCoil', letterCode: undefined });
    const s = settings({ letterCodeScheme: 'twoLetter' });
    expect(proposeProductCode([], r, s)).toBe('KF1');
    expect(proposeProductCode([dev('KF1', 'f-a1', 'l-s1')], r, s)).toBe('KF2');
  });

  it('Einbuchstabenschema nimmt den Buchstaben der Funktion', () => {
    expect(
      proposeProductCode([], req({ functionKind: 'motor', letterCode: undefined }), settings()),
    ).toBe('M1');
  });

  it('fremde Codes werden ignoriert (K1A, KF1, K, leer, K01 zählt als 1)', () => {
    const ds = [
      dev('K1A', 'f-a1', 'l-s1'),
      dev('KF1', 'f-a1', 'l-s1'),
      dev('K', 'f-a1', 'l-s1'),
      dev('', 'f-a1', 'l-s1', 'd-empty'),
      dev('Q1', 'f-a1', 'l-s1'),
    ];
    expect(proposeProductCode(ds, req(), settings())).toBe('K1');
    expect(proposeProductCode([dev('K01', 'f-a1', 'l-s1')], req(), settings())).toBe('K2');
  });

  it('eigener Kennbuchstabe überschreibt den Vorschlag', () => {
    expect(proposeProductCode([], req({ letterCode: 'QB' }), settings())).toBe('QB1');
  });

  it('akzeptiert beliebige Iterables', () => {
    function* gen(): Generator<Device> {
      yield dev('K1', 'f-a1', 'l-s1');
    }
    expect(proposeProductCode(gen(), req(), settings())).toBe('K2');
  });
});

describe('naturalCompareDesignation', () => {
  it('K2 vor K10', () => {
    expect(naturalCompareDesignation('K2', 'K10')).toBeLessThan(0);
    expect(naturalCompareDesignation('K10', 'K2')).toBeGreaterThan(0);
    expect(naturalCompareDesignation('K2', 'K2')).toBe(0);
  });

  it('sortiert gemischte Kennzeichen natürlich', () => {
    const list = ['=A10-K1', '=A2-K10', '=A2-K2', 'QA1', 'K1', 'K1A', 'K01'];
    const sorted = [...list].sort(naturalCompareDesignation);
    expect(sorted).toEqual(
      ['=A2-K10', '=A2-K2', '=A10-K1', 'K01', 'K1', 'K1A', 'QA1'].sort(naturalCompareDesignation),
    );
    expect(sorted.indexOf('=A2-K2')).toBeLessThan(sorted.indexOf('=A2-K10') + 1);
    expect(sorted.indexOf('=A2-K2')).toBeLessThan(sorted.indexOf('=A10-K1'));
  });

  it('ist antisymmetrisch und deterministisch bei führenden Nullen', () => {
    expect(naturalCompareDesignation('K01', 'K1')).toBe(-naturalCompareDesignation('K1', 'K01'));
    expect(naturalCompareDesignation('K01', 'K1')).not.toBe(0);
  });
});
