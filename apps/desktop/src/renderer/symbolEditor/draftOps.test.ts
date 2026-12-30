import { describe, expect, it } from 'vitest';
import { ecadError } from '@ecad/core';
import { newSymbolDefinition } from '@ecad/symbols';
import {
  PerPath,
  allRefs,
  canChoosePerPath,
  chooseContactKind,
  copyOfLibrarySymbol,
  freeSlotKey,
  issueOf,
  makeArc,
  makeCircle,
  makeLine,
  makePolyline,
  makeRectangle,
  makeText,
  nextDirection,
  pathContacts,
  reasonKey,
  selectionPivot,
  splitField,
  uniqueKey,
  withContactKind,
  withFilled,
} from './draftOps';

describe('Grundformen', () => {
  it('lehnt entartete Formen ab', () => {
    expect(makeLine({ x: 0, y: 0 }, { x: 0, y: 0 })).toBeNull();
    expect(makeRectangle({ x: 0, y: 0 }, { x: 100, y: 0 })).toBeNull();
    expect(makeCircle({ x: 0, y: 0 }, { x: 0, y: 0 })).toBeNull();
    expect(makePolyline([{ x: 0, y: 0 }], false)).toBeNull();
    expect(makeText({ x: 0, y: 0 }, '  ', 250)).toBeNull();
  });

  it('normalisiert Rechteck und Kreis', () => {
    expect(makeRectangle({ x: 400, y: 300 }, { x: -400, y: -100 })).toMatchObject({
      origin: { x: -400, y: -100 },
      width: 800,
      height: 400,
    });
    expect(makeCircle({ x: 0, y: 0 }, { x: 300, y: 400 })).toMatchObject({ radius: 500 });
  });

  it('baut einen Bogen aus Mittelpunkt, Start und Ende', () => {
    const arc = makeArc({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 });
    expect(arc).toMatchObject({ kind: 'arc', radius: 100, startAngle: 0, sweepAngle: 90_000 });
    expect(makeArc({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 })).toBeNull();
  });
});

describe('Anschlüsse und Platzhalter', () => {
  it('dreht die Richtung im Uhrzeigersinn', () => {
    expect(nextDirection('up')).toBe('right');
    expect(nextDirection('left')).toBe('up');
  });

  it('vergibt freie Platzhalterschlüssel', () => {
    const def = newSymbolDefinition('resistor');
    expect(freeSlotKey(def, 'device.designation')).toBe('designation2');
    expect(freeSlotKey(def, 'crossReference')).toBe('crossReference');
    expect(freeSlotKey(def, 'device.property.technicalData')).toBe('propTechnicalData');
  });
});

describe('Auswahl und Drehpunkt', () => {
  it('nimmt für das ganze Symbol den Ursprung', () => {
    const def = newSymbolDefinition('resistor');
    expect(selectionPivot(def, allRefs(def), 400)).toEqual({ x: 0, y: 0 });
  });

  it('rundet den Drehpunkt einer Teilauswahl auf das Raster', () => {
    const base = newSymbolDefinition('resistor');
    const def = {
      ...base,
      graphics: [
        makeRectangle({ x: 100, y: 100 }, { x: 700, y: 500 }),
        makeLine({ x: 0, y: 0 }, { x: 1, y: 0 }),
      ].flatMap((g) => (g === null ? [] : [g])),
    };
    expect(selectionPivot(def, [{ type: 'graphic', index: 0 }], 400)).toEqual({ x: 400, y: 400 });
  });
});

describe('Kopie und Metadaten', () => {
  it('erzeugt eindeutige Schlüssel', () => {
    expect(uniqueKey('a.b-copy', new Set())).toBe('a.b-copy');
    expect(uniqueKey('a.b-copy', new Set(['a.b-copy']))).toBe('a.b-copy2');
  });

  it('kopiert ein Bibliothekssymbol mit neuem Schlüssel und Namenszusatz', () => {
    const def = { ...newSymbolDefinition('contactNO', 'contact.no'), revision: 7 };
    const copy = copyOfLibrarySymbol(def, new Set(['contact.no-copy']), {
      de: '(Kopie)',
      en: '(copy)',
    });
    expect(copy.key).toBe('contact.no-copy2');
    expect(copy.revision).toBe(1);
    expect(copy.name.de.endsWith('(Kopie)')).toBe(true);
    expect(copy.name.en.endsWith('(copy)')).toBe(true);
  });

  it('setzt und entfernt die Kontaktart', () => {
    const def = newSymbolDefinition('contactNO');
    const nc = withContactKind(def, 'NC');
    expect(nc.contactKind).toBe('NC');
    expect('contactKind' in withContactKind(nc, null)).toBe(false);
  });

  it('Kontaktart je Durchgang wählen und wieder verlassen', () => {
    const base = newSymbolDefinition('selectorSwitch');
    expect(canChoosePerPath(base)).toBe(false);
    const at = (id: string, x: number, y: number) => ({
      id,
      position: { x, y },
      direction: y < 0 ? ('up' as const) : ('down' as const),
      defaultName: id === 'c4' ? '' : id.slice(1),
      nameLabel: null,
    });
    const connections = [
      at('c1', 0, -400),
      at('c2', 0, 400),
      at('c3', 400, -400),
      at('c4', 400, 400),
    ];
    const def = { ...base, connections };
    expect(canChoosePerPath(def)).toBe(true);
    expect(canChoosePerPath({ ...def, functionKind: 'fuse' as const })).toBe(false);
    expect(pathContacts(def)).toEqual([]);
    const on = chooseContactKind(def, PerPath);
    expect(pathContacts(on)).toEqual([
      { from: '1', to: '2', kind: 'NO' },
      { from: '3', to: '#c4', kind: 'NO' },
    ]);
    expect(chooseContactKind(on, 'NC')).toEqual({ ...def, contactKind: 'NC' });
    expect(chooseContactKind(on, '')).toEqual(def);
  });

  it('füllt nur geschlossene Formen', () => {
    const open = makePolyline(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
      false,
    );
    expect(open === null ? null : withFilled(open, true)).toMatchObject({ filled: false });
    const rect = makeRectangle({ x: 0, y: 0 }, { x: 100, y: 100 });
    expect(rect === null ? null : withFilled(rect, true)).toMatchObject({ filled: true });
  });
});

describe('Prüfmeldungen', () => {
  it('liest Grund und Feld aus dem Fehler', () => {
    const error = ecadError('INVALID_SYMBOL_LIBRARY', {
      reason: 'offGrid',
      field: 'connections[1].position',
    });
    expect(issueOf(error)).toEqual({ reason: 'offGrid', field: 'connections[1].position' });
    expect(splitField('connections[1].position')).toEqual({
      root: 'connections',
      number: 2,
      rest: 'position',
    });
    expect(splitField('name.de')).toEqual({ root: 'name', number: null, rest: 'de' });
  });

  it('kennt unbekannte Gründe nur als „other“', () => {
    expect(reasonKey('offGrid')).toBe('offGrid');
    expect(reasonKey('whatever')).toBe('other');
  });
});
