import type {
  ArticleFunctionTemplateId,
  GetArticleFunctionTemplate,
} from '../contracts/articleFunctions';
import { parseFunctionNotation } from './functionNotation';

/**
 * Neutrale Vorlagen für Funktionen (Contract `GetArticleFunctionTemplate`, ADR 0085). Texte:
 * `articleFunctions.template.<id>`.
 *
 * Selbst zusammengestellt nach der verbreiteten Anschlussbezeichnung von Schaltgeräten, ohne Herstellerbezug und nicht
 * gegen einen Normtext geprüft. Was unsicher ist, steht in docs/reviews/M14-funktionen.md. Die Reihenfolge ist die
 * Reihenfolge der Vergabe: Hauptfunktion zuerst, dann die Kontakte nach Ordnungsziffer.
 */
const Notations: Readonly<Record<ArticleFunctionTemplateId, string>> = {
  contactor3pNo: 'Schützspule A1/A2; Haupt 1/2 3/4 5/6; S 13/14',
  contactor3pNc: 'Schützspule A1/A2; Haupt 1/2 3/4 5/6; Ö 21/22',
  contactor3pNoNc: 'Schützspule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22',
  // Hilfsschütz: Relaisspule, damit der zweibuchstabige Vorschlag KF lautet und nicht QA (Leistung schalten).
  auxContactor4No: 'Relaisspule A1/A2; S 13/14 23/24 33/34 43/44',
  auxContactor3No1Nc: 'Relaisspule A1/A2; S 13/14; Ö 21/22; S 33/34 43/44',
  auxContactor2No2Nc: 'Relaisspule A1/A2; S 13/14; Ö 21/22 31/32; S 43/44',
  relay1Co: 'Relaisspule A1/A2; W 11/12/14',
  relay2Co: 'Relaisspule A1/A2; W 11/12/14 21/22/24',
  relay4Co: 'Relaisspule A1/A2; W 11/12/14 21/22/24 31/32/34 41/42/44',
  motorProtector: 'Motorschutz 1/2 3/4 5/6',
  motorProtectorNoNc: 'Motorschutz 1/2 3/4 5/6; S 13/14; Ö 21/22',
  overloadRelay: 'Überlast 1/2 3/4 5/6; ÜÖ 95/96; ÜS 97/98',
  breaker1p: 'LS 1/2',
  breaker2p: 'LS 1/2 3/4',
  breaker3p: 'LS 1/2 3/4 5/6',
  breaker4p: 'LS 1/2 3/4 5/6 7/8',
  rcd2p: 'FI 1/2 3/4',
  rcd4p: 'FI 1/2 3/4 5/6 7/8',
  fuse1p: 'Sicherung 1/2',
  powerSupply: 'Netzteil L/N/+/-',
  pushbuttonNo: 'TS 13/14',
  pushbuttonNc: 'TÖ 21/22',
  lamp: 'Leuchte X1/X2',
  emergencyStop1Nc: 'NotHalt 11/12',
  emergencyStop2Nc: 'NotHalt 11/12 21/22',
  // Blöcke zählen ab 5 weiter, damit sie nicht mit den eingebauten Kontakten des Schützes zusammenfallen.
  auxBlock2No: 'S 53/54 63/64',
  auxBlockNoNc: 'S 53/54; Ö 61/62',
  auxBlock2Nc: 'Ö 51/52 61/62',
};

/** Jeder Aufruf liefert eine eigene Liste. */
export const getArticleFunctionTemplate: GetArticleFunctionTemplate = (id) => {
  const parsed = parseFunctionNotation(Notations[id]);
  if (!parsed.ok || parsed.functions === null) throw new Error(`invalid function template: ${id}`);
  return parsed.functions;
};
