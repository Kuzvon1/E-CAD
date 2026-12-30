import type { ContactCircuit, ContactPole, ResolveContactPoles } from '../contracts/crossReference';
import type { ContactKind, FunctionKind } from '../contracts/device';
import type { SymbolConnectionPoint, SymbolDefinition } from '../contracts/symbol';
import { resolvePotentialPaths } from './connectivityRules';
import { resolveContactKind } from './contactKind';

/**
 * Kontaktpole eines Symbols für Querverweise und Kontaktspiegel (ADR 0026/0027).
 *
 * Fachliche Grundlage in eigenen Worten (keine Normwiedergabe; Orientierung an der verbreiteten
 * Anschlussbezeichnung von Schaltgeräten, vgl. IEC 60947-1 / EN 50005, und an IEC 81346 für die
 * Zuordnung zum Betriebsmittel):
 * - Hauptstromkontakte (Hauptbahnen von Schützen, Leistungs-/Motorschutzschaltern, Hauptschaltern)
 *   tragen einstellige Bezeichnungen (1–2, 3–4, 5–6 bzw. L1–T1 …).
 * - Hilfskontakte (Steuerstrom) tragen zweistellige Bezeichnungen: Ordnungsziffer + Funktionsziffer.
 *   Funktionsziffer 1–2 Öffner, 3–4 Schließer, 5–6 Öffner und 7–8 Schließer mit Sonderfunktion
 *   (z. B. Überlast, verzögert). Beim Wechsler ist .1 der gemeinsame Anschluss, .2 die Öffnerseite,
 *   .4 die Schließerseite (11/12/14).
 *
 * Ablauf:
 * 0. Nennt das Symbol die Kontaktart je Durchgang (`pathContactKinds`, M14, ADR 0090), ist jedes Paar ein eigener Pol
 *    mit genau dieser Art: kein Wechsler, keine Deutung über die Bezeichnung. Schritte 1 bis 3 entfallen.
 * 1. `resolveContactKind` = `null` oder Tabelle `ContactCircuitRules` = „kein Schaltglied“ → keine Pole.
 * 2. Paare aus `resolvePotentialPaths` (ein Paar = ein Potenzialdurchgang [oben, unten]).
 * 3. Kontaktart NO/NC: jedes Paar ein Pol. Kontaktart CO: zwei Paare mit gemeinsamem Anschluss bilden
 *    einen Wechsler-Pol `[gemeinsam, Schließerseite, Öffnerseite]`; übrige Paare (z. B. Doppeltaster mit
 *    getrenntem Öffner und Schließer) werden einzeln über die Funktionsziffer als NO/NC eingestuft.
 * 4. `circuit` aus der Tabelle; bei `marking: true` entscheidet die Anschlussbezeichnung des Pols
 *    (`defaultName`): einstellig → Hauptstrom, zweistellig → Hilfsstrom, sonst Tabellenwert.
 * 5. Reihenfolge: x des ersten Anschlusses (lokal), dann dessen ID.
 *
 * Grenzen (in der Übergabe benannt): Eingestuft wird mit den Bezeichnungen der Definition, nicht mit
 * Überschreibungen der Instanz (das Ergebnis hängt nur vom Symbol ab). Symbole ohne Potenzialdurchgang
 * (z. B. 3-Leiter-Sensoren) haben keine Pole, auch wenn sie eine Kontaktart haben.
 */

export interface ContactCircuitRule {
  /** Standard-Stromkreis der Pole oder `null` = kein Schaltglied (keine Pole, auch mit `contactKind`). */
  readonly circuit: ContactCircuit | null;
  /** Anschlussbezeichnung des Pols entscheidet (einstellig → `main`, zweistellig → `auxiliary`). */
  readonly marking: boolean;
  /** `true` = HINWEIS: Einstufung hängt von Bauart/Projekt ab; Bibliothek kann über Namen steuern. */
  readonly uncertain: boolean;
}

const none: ContactCircuitRule = { circuit: null, marking: false, uncertain: false };
const aux: ContactCircuitRule = { circuit: 'auxiliary', marking: false, uncertain: false };
const auxMarked: ContactCircuitRule = { circuit: 'auxiliary', marking: true, uncertain: true };
const auxHint: ContactCircuitRule = { circuit: 'auxiliary', marking: false, uncertain: true };
const mainMarked: ContactCircuitRule = { circuit: 'main', marking: true, uncertain: false };
const mainMarkedHint: ContactCircuitRule = { circuit: 'main', marking: true, uncertain: true };

/** Tabelle für ALLE `FunctionKinds` (Test prüft Vollständigkeit). */
export const ContactCircuitRules: Readonly<Record<FunctionKind, ContactCircuitRule>> =
  Object.freeze({
    // Potenzial/Grafik
    earth: none,
    protectiveEarth: none,
    functionalEarth: none,
    chassis: none,
    shield: none,
    graphic: none,
    // Antriebe/Spulen: Hauptdarstellung, kein Schaltglied.
    coil: none,
    contactorCoil: none,
    relayCoil: none,
    timeRelayOnDelayCoil: none,
    timeRelayOffDelayCoil: none,
    latchingRelayCoil: none,
    thermalTrip: none,
    solenoidValveCoil: none,
    // Allgemeine Kontakte: meist Hilfskontakte. Die Bezeichnung entscheidet, damit der Hauptstrom-
    // Öffner der Bibliothek (`contact.power.nc`, Funktion `contactNC`, Anschlüsse 1/2) als Hauptkontakt
    // erscheint, ohne neue Funktionsart (Fachprüfung A2).
    contactNO: auxMarked,
    contactNC: auxMarked,
    contactNOEarly: auxMarked,
    contactNCLate: auxMarked,
    contactCO: aux,
    // Zeitkontakte sind Hilfskontakte.
    contactNOOnDelay: aux,
    contactNCOnDelay: aux,
    contactNOOffDelay: aux,
    contactNCOffDelay: aux,
    // Hauptkontakt des Schützes; ein im Symbol integrierter Hilfskontakt (13/14) wird über die
    // Bezeichnung erkannt.
    powerContactNO: mainMarked,
    // Überlast-Hilfskontakte 95/96 und 97/98 (Steuerstrom).
    thermalContactNC: aux,
    thermalContactNO: aux,
    // Befehlsgeräte im Steuerstromkreis.
    pushbuttonNO: aux,
    pushbuttonNC: aux,
    pushbuttonCO: aux,
    emergencyStop: aux,
    selectorSwitch: auxHint,
    keySwitch: aux,
    footSwitch: aux,
    positionSwitchNO: aux,
    positionSwitchNC: aux,
    // HINWEIS: Nockenschalter gibt es für Steuer- und Hauptstrom; Bezeichnung entscheidet.
    rotarySwitch: auxMarked,
    mainSwitch: mainMarked,
    loadBreakSwitch: mainMarked,
    // Schutz: Sicherungen und Überspannungsschutz sind keine Schaltglieder mit Kontaktart.
    fuse: none,
    fuseDisconnector: mainMarkedHint,
    circuitBreaker: mainMarked,
    residualCurrentDevice: mainMarked,
    residualCurrentBreakerOvercurrent: mainMarked,
    // Motorschutzschalter/Überlastrelais: Hauptbahnen = Hauptstrom, integrierte Hilfskontakte
    // (13/14, 21/22, 95/96 …) über die Bezeichnung = Hilfsstrom.
    motorProtectiveSwitch: mainMarked,
    overloadRelay: mainMarked,
    surgeProtector: none,
    // Maschinen, Umformer
    motor: none,
    generator: none,
    fan: none,
    pump: none,
    heater: none,
    transformer: none,
    autotransformer: none,
    currentTransformer: none,
    powerSupply: none,
    rectifier: none,
    frequencyConverter: none,
    // Klemmen/Steckverbinder
    terminal: none,
    terminalDisconnect: none,
    terminalPE: none,
    terminalN: none,
    terminalFuse: none,
    plugPin: none,
    socketPin: none,
    // Melden/Messen
    lamp: none,
    horn: none,
    buzzer: none,
    meter: none,
    counter: none,
    // Sensorik mit Schaltausgang: Steuerstrom.
    proximitySensor: aux,
    photoelectricSensor: aux,
    pressureSwitch: aux,
    temperatureSwitch: aux,
    levelSwitch: aux,
    flowSwitch: aux,
    temperatureSensor: none,
    analogSensor: none,
    encoder: none,
    // SPS: nur der Relaisausgang ist ein potenzialfreier Kontakt.
    plcDigitalInput: none,
    plcDigitalOutput: none,
    plcAnalogInput: none,
    plcAnalogOutput: none,
    plcRelayOutput: aux,
    plcCounterInput: none,
    plcPowerSupply: none,
    // Bauelemente
    resistor: none,
    potentiometer: none,
    capacitor: none,
    diode: none,
    zenerDiode: none,
    lightEmittingDiode: none,
    inductor: none,
    battery: none,
    // HINWEIS: Black Box mit gesetzter Kontaktart (Projektsymbol) – Bezeichnung entscheidet.
    blackBox: auxMarked,
    // M11: keine Kontakte.
    fluidCylinder: none,
    fluidMotor: none,
    fluidPump: none,
    fluidCompressor: none,
    fluidDirectionalValve: none,
    fluidPressureValve: none,
    fluidFlowValve: none,
    fluidCheckValve: none,
    fluidShutoffValve: none,
    fluidAccumulator: none,
    fluidConditioner: none,
    fluidGauge: none,
    fluidPort: none,
    processVessel: none,
    processHeatExchanger: none,
    processMachine: none,
    processValve: none,
    processInstrument: none,
    buildingBusSupply: none,
    buildingBusCoupler: none,
    buildingBusGateway: none,
    buildingBusSensor: none,
    buildingBusActuator: none,
  });

// ---------------------------------------------------------------------------
// Anschlussbezeichnungen
// ---------------------------------------------------------------------------

/** Hauptstrom-Bezeichnung: einstellig (1 … 9) oder L1/T1, 1L1/2T1. */
const MainMarking = /^(?:[1-9]|[1-9]?[LT][1-9])$/;
/** Hilfsstrom-Bezeichnung: zweistellig (Ordnungs- + Funktionsziffer), z. B. 13, 21, 95. */
const AuxMarking = /^[0-9][1-9]$/;

/** Stromkreis nach Bezeichnung: alle einstellig → main, alle zweistellig → auxiliary, sonst `null`. */
export function contactCircuitFromMarking(names: readonly string[]): ContactCircuit | null {
  if (names.length === 0) return null;
  if (names.every((n) => MainMarking.test(n))) return 'main';
  if (names.every((n) => AuxMarking.test(n))) return 'auxiliary';
  return null;
}

/** Funktionsziffer (letzte Ziffer einer zweistelligen Bezeichnung) → Öffner/Schließer, sonst `null`. */
function kindFromFunctionDigit(names: readonly string[]): 'NO' | 'NC' | null {
  let result: 'NO' | 'NC' | null = null;
  for (const n of names) {
    if (!AuxMarking.test(n)) return null;
    const d = n.charAt(1);
    const k = d === '1' || d === '2' || d === '5' || d === '6' ? 'NC' : d === '9' ? null : 'NO';
    if (k === null || (result !== null && result !== k)) return null;
    result = k;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Polbildung
// ---------------------------------------------------------------------------

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const poleCache = new WeakMap<SymbolDefinition, readonly ContactPole[]>();
const EMPTY: readonly ContactPole[] = Object.freeze([]);

interface Draft {
  readonly kind: ContactKind;
  readonly ids: readonly string[];
}

/**
 * Wechsler-Seiten zu einem gemeinsamen Anschluss: `[Schließerseite, Öffnerseite]`.
 * 1. Bezeichnung: Funktionsziffer 4 (bzw. 3/8/7) = Schließer-, 2 (bzw. 1/6/5) = Öffnerseite.
 * 2. Sonst Zeichnung: Konvention der Bibliothek (Öffnerseite links, Schließerseite rechts; lokal, vor
 *    Drehen/Spiegeln). HINWEIS: reine Darstellungskonvention, nicht aus der Grafik abgeleitet.
 */
function changeoverSides(
  a: SymbolConnectionPoint,
  b: SymbolConnectionPoint,
): [SymbolConnectionPoint, SymbolConnectionPoint] {
  const last = (c: SymbolConnectionPoint): string => c.defaultName.trim().slice(-1);
  const isNo = (c: SymbolConnectionPoint): boolean => ['4', '3', '8', '7'].includes(last(c));
  const isNc = (c: SymbolConnectionPoint): boolean => ['2', '1', '6', '5'].includes(last(c));
  if (isNo(a) && isNc(b)) return [a, b];
  if (isNo(b) && isNc(a)) return [b, a];
  const order = a.position.x - b.position.x || cmpStr(a.id, b.id);
  return order < 0 ? [b, a] : [a, b];
}

function buildPoles(def: SymbolDefinition): readonly ContactPole[] {
  const kind = resolveContactKind(def);
  const rule = ContactCircuitRules[def.functionKind];
  const pathKinds = def.pathContactKinds;
  if ((kind === null && pathKinds === undefined) || rule.circuit === null) return EMPTY;
  const byId = new Map(def.connections.map((c) => [c.id, c]));
  const known = ([a, b]: readonly [string, string]): boolean => byId.has(a) && byId.has(b);
  const paths = resolvePotentialPaths(def);
  const pairs = paths.filter(known);
  // Parallel zu `pairs`; leer ohne Angabe je Durchgang.
  const ownKinds = pathKinds?.filter((_, i) => known(paths[i] ?? ['', ''])) ?? [];
  if (pairs.length === 0) return EMPTY;
  const name = (id: string): string => byId.get(id)?.defaultName.trim() ?? '';

  const drafts: Draft[] = [];
  const used = new Set<number>();
  if (kind === 'CO' && pathKinds === undefined) {
    // Paare mit gemeinsamem Anschluss gruppieren; genau zwei Paare = ein Wechsler.
    for (let i = 0; i < pairs.length; i++) {
      if (used.has(i)) continue;
      const p = pairs[i];
      if (p === undefined) continue;
      for (let j = i + 1; j < pairs.length; j++) {
        if (used.has(j)) continue;
        const q = pairs[j];
        if (q === undefined) continue;
        const common = p.find((id) => q.includes(id));
        if (common === undefined) continue;
        const sharers = pairs.filter((r) => r.includes(common)).length;
        if (sharers !== 2) continue;
        const otherP = p[0] === common ? p[1] : p[0];
        const otherQ = q[0] === common ? q[1] : q[0];
        const cp = byId.get(otherP);
        const cq = byId.get(otherQ);
        if (cp === undefined || cq === undefined || otherP === otherQ) continue;
        const [noSide, ncSide] = changeoverSides(cp, cq);
        drafts.push({ kind: 'CO', ids: [common, noSide.id, ncSide.id] });
        used.add(i);
        used.add(j);
        break;
      }
    }
  }
  pairs.forEach((p, i) => {
    if (used.has(i)) return;
    // Übrige Paare eines Wechsler-Symbols: Art über die Funktionsziffer, ersatzweise Schließer.
    const k: ContactKind =
      ownKinds[i] ??
      (kind === 'CO' || kind === null ? (kindFromFunctionDigit(p.map(name)) ?? 'NO') : kind);
    drafts.push({ kind: k, ids: [p[0], p[1]] });
  });

  const poles = drafts.map((d): ContactPole => {
    const names = d.ids.map(name);
    let circuit: ContactCircuit = rule.circuit ?? 'auxiliary';
    let poleKind = d.kind;
    if (rule.marking) {
      const marked = contactCircuitFromMarking(names);
      if (marked !== null) circuit = marked;
      // Integrierter Hilfskontakt in einem Hauptstromgerät (z. B. Motorschutzschalter mit 21/22):
      // Art aus der Funktionsziffer, da die Kontaktart des Symbols für die Hauptbahnen gilt.
      if (
        pathKinds === undefined &&
        rule.circuit === 'main' &&
        marked === 'auxiliary' &&
        poleKind !== 'CO'
      ) {
        poleKind = kindFromFunctionDigit(names) ?? poleKind;
      }
    }
    return Object.freeze({ kind: poleKind, circuit, connectionIds: Object.freeze([...d.ids]) });
  });
  const firstX = (p: ContactPole): number => byId.get(p.connectionIds[0] ?? '')?.position.x ?? 0;
  poles.sort(
    (a, b) => firstX(a) - firstX(b) || cmpStr(a.connectionIds[0] ?? '', b.connectionIds[0] ?? ''),
  );
  return Object.freeze(poles);
}

/** Pole eines Symbols (`ResolveContactPoles`), zwischengespeichert je Definitionsobjekt. */
export const resolveContactPoles: ResolveContactPoles = (definition) => {
  const known = poleCache.get(definition);
  if (known !== undefined) return known;
  const result = buildPoles(definition);
  poleCache.set(definition, result);
  return result;
};

/**
 * Vorschlag für `pathContactKinds`, parallel zu `resolvePotentialPaths`: bisherige Art des Pols, beim Wechsler die der
 * Seite; hat das Symbol keine Kontaktart, die Funktionsziffer, ersatzweise Schließer.
 */
export function proposePathContactKinds(def: SymbolDefinition): readonly ('NO' | 'NC')[] {
  const poles = resolveContactPoles(def);
  const names = new Map(def.connections.map((c) => [c.id, c.defaultName.trim()]));
  return resolvePotentialPaths(def).map((path) => {
    const pole = poles.find((p) => path.every((id) => p.connectionIds.includes(id)));
    if (pole?.kind === 'CO') return path.includes(pole.connectionIds[1] ?? '') ? 'NO' : 'NC';
    return pole?.kind ?? kindFromFunctionDigit(path.map((id) => names.get(id) ?? '')) ?? 'NO';
  });
}

/**
 * Pole eines Symbols nach gemeinsamen Anschlüssen gruppiert (Wahlschalter mit einem Eingang und mehreren Ausgängen), in
 * der Reihenfolge der Pole. In einer Gruppe hängt jeder Pol nach dem ersten an einem früheren.
 */
export function groupBySharedConnection<T extends { readonly connectionIds: readonly string[] }>(
  poles: readonly T[],
): T[][] {
  const groups: T[][] = [];
  const open = new Set(poles);
  for (const first of poles) {
    if (!open.delete(first)) continue;
    const group = [first];
    const ids = new Set(first.connectionIds);
    for (;;) {
      const next = [...open].find((p) => p.connectionIds.some((id) => ids.has(id)));
      if (next === undefined) break;
      open.delete(next);
      group.push(next);
      for (const id of next.connectionIds) ids.add(id);
    }
    groups.push(group);
  }
  return groups;
}
