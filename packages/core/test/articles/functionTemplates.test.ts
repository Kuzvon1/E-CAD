/** M14 T3: neutrale Vorlagen (ADR 0085), Abnahme 4 (Prüfung; Schaltzeichen: packages/symbols/test/functionSymbols). */
import { describe, expect, it } from 'vitest';
import {
  ArticleFunctionTemplateIds,
  FunctionDefinitions,
  formatFunctionNotation,
  getArticleFunctionTemplate,
  validateArticleData,
} from '../../src/index';
import { articleData } from '../articlesHelpers';

/** Von Hand geschrieben, damit eine Änderung an Wörtern oder Vorlagen auffällt. */
const Expected: Readonly<Record<string, string>> = {
  contactor3pNo: 'ContactorCoil A1/A2; Main 1/2 3/4 5/6; NO 13/14',
  contactor3pNc: 'ContactorCoil A1/A2; Main 1/2 3/4 5/6; NC 21/22',
  contactor3pNoNc: 'ContactorCoil A1/A2; Main 1/2 3/4 5/6; NO 13/14; NC 21/22',
  auxContactor4No: 'RelayCoil A1/A2; NO 13/14 23/24 33/34 43/44',
  auxContactor3No1Nc: 'RelayCoil A1/A2; NO 13/14; NC 21/22; NO 33/34 43/44',
  auxContactor2No2Nc: 'RelayCoil A1/A2; NO 13/14; NC 21/22 31/32; NO 43/44',
  relay1Co: 'RelayCoil A1/A2; CO 11/12/14',
  relay2Co: 'RelayCoil A1/A2; CO 11/12/14 21/22/24',
  relay4Co: 'RelayCoil A1/A2; CO 11/12/14 21/22/24 31/32/34 41/42/44',
  motorProtector: 'MotorProtector 1/2 3/4 5/6',
  motorProtectorNoNc: 'MotorProtector 1/2 3/4 5/6; NO 13/14; NC 21/22',
  overloadRelay: 'Overload 1/2 3/4 5/6; OLNC 95/96; OLNO 97/98',
  breaker1p: 'Breaker 1/2',
  breaker2p: 'Breaker 1/2 3/4',
  breaker3p: 'Breaker 1/2 3/4 5/6',
  breaker4p: 'Breaker 1/2 3/4 5/6 7/8',
  rcd2p: 'RCD 1/2 3/4',
  rcd4p: 'RCD 1/2 3/4 5/6 7/8',
  fuse1p: 'Fuse 1/2',
  powerSupply: 'PSU L/N/+/-',
  pushbuttonNo: 'PBNO 13/14',
  pushbuttonNc: 'PBNC 21/22',
  lamp: 'Lamp X1/X2',
  emergencyStop1Nc: 'EStop 11/12',
  emergencyStop2Nc: 'EStop 11/12 21/22',
  auxBlock2No: 'NO 53/54 63/64',
  auxBlockNoNc: 'NO 53/54; NC 61/62',
  auxBlock2Nc: 'NC 51/52 61/62',
};

describe('Vorlagen', () => {
  it('28 Stück, alle erwartet', () => {
    expect(ArticleFunctionTemplateIds).toHaveLength(28);
    expect(Object.keys(Expected).sort()).toEqual([...ArticleFunctionTemplateIds].sort());
  });

  it.each(ArticleFunctionTemplateIds)('%s: Inhalt, Prüfung, eindeutige Namen', (id) => {
    const functions = getArticleFunctionTemplate(id);
    expect(formatFunctionNotation(functions, 'en')).toBe(Expected[id]);
    const checked = validateArticleData(articleData('V-1', { functions }));
    expect(checked.ok && checked.value.functions).toEqual(functions);
    const names = functions.flatMap((f) => f.poles.flat());
    expect(new Set(names).size).toBe(names.length);
    // Hilfskontaktblöcke werden angebaut und haben keine Hauptfunktion.
    const main = functions.findIndex((f) => FunctionDefinitions[f.kind].isMainFunction);
    expect(main).toBe(id.startsWith('auxBlock') ? -1 : 0);
  });

  it('jeder Block passt an jedes Schütz: keine gemeinsamen Namen', () => {
    const namesOf = (id: (typeof ArticleFunctionTemplateIds)[number]): string[] =>
      getArticleFunctionTemplate(id).flatMap((f) => f.poles.flat());
    const blocks = ArticleFunctionTemplateIds.filter((id) => id.startsWith('auxBlock'));
    const contactors = ArticleFunctionTemplateIds.filter((id) => /^(aux)?contactor/i.test(id));
    expect(contactors).toHaveLength(6);
    for (const c of contactors) {
      const own = new Set(namesOf(c));
      for (const b of blocks)
        expect(
          namesOf(b).filter((n) => own.has(n)),
          `${c} ${b}`,
        ).toEqual([]);
    }
  });

  it('jeder Aufruf liefert eine eigene Liste', () => {
    expect(getArticleFunctionTemplate('lamp')).not.toBe(getArticleFunctionTemplate('lamp'));
  });
});
