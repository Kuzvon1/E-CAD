import { describe, expect, it } from 'vitest';
import {
  DisciplineFunctionKinds,
  DisciplinePageKinds,
  DisciplineRepresentationKinds,
  FunctionKinds,
  PageDisciplines,
  PageKinds,
  RepresentationKinds,
} from '../../src/contracts';
import { PlcFieldRoles } from '../../src/plc/fieldRoles';
import { PotentialPathRules } from '../../src/rules/connectivityRules';
import { ContactCircuitRules } from '../../src/rules/contactPoles';
import { FunctionDefinitions } from '../../src/rules/functionDefinitions';

describe('M11: neue Arten in den Contracts', () => {
  it('hängt Seiten-, Darstellungs- und Funktionsarten am Ende an', () => {
    expect(PageKinds.slice(-DisciplinePageKinds.length)).toEqual([...DisciplinePageKinds]);
    expect(RepresentationKinds.slice(-DisciplineRepresentationKinds.length)).toEqual([
      ...DisciplineRepresentationKinds,
    ]);
    expect(FunctionKinds.slice(-DisciplineFunctionKinds.length)).toEqual([
      ...DisciplineFunctionKinds,
    ]);
  });

  it('kennt zu jeder Seitenart eine Fachrichtung', () => {
    expect(Object.keys(PageDisciplines).sort()).toEqual([...PageKinds].sort());
    expect(PageDisciplines.overview).toBe('electrical');
  });

  it('gibt den neuen Funktionsarten weder Potenzialweg noch Kontakt noch SPS-Rolle', () => {
    for (const kind of DisciplineFunctionKinds) {
      expect(PotentialPathRules[kind].behavior, kind).toBe('none');
      expect(ContactCircuitRules[kind].circuit, kind).toBeNull();
      expect(PlcFieldRoles[kind], kind).toBeNull();
      expect(FunctionDefinitions[kind].contactKind, kind).toBeNull();
      expect(FunctionDefinitions[kind].requiresDevice, kind).toBe(kind !== 'fluidPort');
      expect(FunctionDefinitions[kind].isMainFunction, kind).toBe(kind !== 'fluidPort');
    }
  });
});
