import type { FunctionKind } from '../contracts/device';
import type { SymbolConnectionPoint, SymbolDefinition } from '../contracts/symbol';
import type { ResolveBridgedConnections, ResolvePotentialPaths } from '../contracts/wiring';

/**
 * Elektrische Bedeutung der Anschlüsse eines Symbols (ADR 0019): Brücken (gleiches Netz) und
 * Potenzialdurchgänge (Netze getrennt, Potenzial wird weitergegeben).
 *
 * Fachliche Grundlage in eigenen Worten (keine Normwiedergabe): Schaltglieder, Schutzorgane und
 * Überlastauslöser liegen im Strompfad in Reihe; was oben anliegt, liegt bei geschlossenem Schaltglied
 * auch unten an. Die Weitergabe gilt unabhängig von der Schaltstellung (Potenzial = „welche Spannung
 * kann hier anliegen“). Verbraucher (Spulen, Motoren, Leuchten, Widerstände …) und Umformer
 * (Transformator, Netzteil, Umrichter) bilden dagegen ein neues bzw. kein Potenzial. Zeichenregel
 * „Energiefluss von oben nach unten“ nach üblicher Dokumentationspraxis (vgl. IEC 61082).
 *
 * Felder der Symboldefinition (`bridgedConnections`, `potentialPaths`) überschreiben den Standard
 * immer, auch als leere Liste (= ausdrücklich keine Brücke/kein Durchgang).
 */

/**
 * Standardverhalten einer Funktion:
 * - `none`: keine Brücke, kein Durchgang.
 * - `bridged`: Klemme – Anschlüsse galvanisch verbunden (gleiches Netz), siehe `resolveBridgedConnections`.
 * - `passThrough`: Schaltglied/Schutzorgan – Potenzialdurchgang zwischen Ober- und Unterseite,
 *   siehe `resolvePotentialPaths`.
 */
export const PotentialPathBehaviors = ['none', 'bridged', 'passThrough'] as const;
export type PotentialPathBehavior = (typeof PotentialPathBehaviors)[number];

export interface PotentialPathRule {
  readonly behavior: PotentialPathBehavior;
  /**
   * `true` = HINWEIS: Einstufung fachlich nicht eindeutig (abhängig von Bauart oder Darstellung).
   * Die Bibliothek setzt im Zweifel die Symbolfelder ausdrücklich; Auswirkungen auf die
   * Regelprüfung bleiben bei `info`/`warning`.
   */
  readonly uncertain: boolean;
}

const none: PotentialPathRule = { behavior: 'none', uncertain: false };
const noneHint: PotentialPathRule = { behavior: 'none', uncertain: true };
const pass: PotentialPathRule = { behavior: 'passThrough', uncertain: false };
const passHint: PotentialPathRule = { behavior: 'passThrough', uncertain: true };
const bridged: PotentialPathRule = { behavior: 'bridged', uncertain: false };
const bridgedHint: PotentialPathRule = { behavior: 'bridged', uncertain: true };

/** Tabelle für ALLE `FunctionKinds` (Test prüft Vollständigkeit). */
export const PotentialPathRules: Readonly<Record<FunctionKind, PotentialPathRule>> = Object.freeze({
  // Potenzial/Grafik: ein Anschluss bzw. reine Grafik.
  earth: none,
  protectiveEarth: none,
  functionalEarth: none,
  chassis: none,
  shield: none,
  graphic: none,
  // Antriebe: Spulen sind Verbraucher.
  coil: none,
  contactorCoil: none,
  relayCoil: none,
  timeRelayOnDelayCoil: none,
  timeRelayOffDelayCoil: none,
  latchingRelayCoil: none,
  // HINWEIS: Der thermische Auslöser liegt physikalisch im Hauptstrom, wird in der Bibliothek aber
  // spulenartig (aufgelöste Darstellung, Wirkverbindung zu Hilfskontakten) gezeichnet. Der Hauptstrom-
  // durchgang gehört zum Symbol `overloadRelay`; deshalb hier kein Durchgang.
  thermalTrip: noneHint,
  solenoidValveCoil: none,
  // Kontakte: Schaltglieder im Strompfad.
  contactNO: pass,
  contactNC: pass,
  contactCO: pass,
  contactNOEarly: pass,
  contactNCLate: pass,
  contactNOOnDelay: pass,
  contactNCOnDelay: pass,
  contactNOOffDelay: pass,
  contactNCOffDelay: pass,
  powerContactNO: pass,
  thermalContactNC: pass,
  thermalContactNO: pass,
  // Handbetätigte Schalter.
  pushbuttonNO: pass,
  pushbuttonNC: pass,
  pushbuttonCO: pass,
  emergencyStop: pass,
  // HINWEIS: Wahl-/Schlüssel-/Drehschalter haben je nach Bauart mehrere Schaltstellungen und Ebenen;
  // der Standard (Ober-/Unterseite, gemeinsamer Anschluss) passt für einfache Darstellungen.
  selectorSwitch: passHint,
  keySwitch: passHint,
  footSwitch: pass,
  // Positionsschalter (mechanisch) sind trotz Kategorie `sensor` Schaltglieder.
  positionSwitchNO: pass,
  positionSwitchNC: pass,
  rotarySwitch: passHint,
  mainSwitch: pass,
  loadBreakSwitch: pass,
  // Schutzorgane: in Reihe im Strompfad.
  fuse: pass,
  fuseDisconnector: pass,
  circuitBreaker: pass,
  residualCurrentDevice: pass,
  residualCurrentBreakerOvercurrent: pass,
  motorProtectiveSwitch: pass,
  // Überlastrelais: Hauptstrombahnen (Bimetall in Reihe).
  overloadRelay: pass,
  // Überspannungsschutz liegt zwischen Leiter und Erde, nicht in Reihe.
  surgeProtector: none,
  // Maschinen: Verbraucher bzw. Quellen.
  motor: none,
  generator: none,
  fan: none,
  pump: none,
  heater: none,
  // Umformer: neues Potenzial auf der Sekundärseite.
  transformer: none,
  autotransformer: none,
  // HINWEIS: Beim Stromwandler ist die Primärseite der durchgeführte Leiter selbst (galvanisch gleich).
  // Hat ein Symbol Primäranschlüsse, setzt die Bibliothek `bridgedConnections` ausdrücklich.
  currentTransformer: noneHint,
  powerSupply: none,
  rectifier: none,
  frequencyConverter: none,
  // Klemmen: Ober- und Unterseite einer Klemmenebene sind ein Leiter.
  terminal: bridged,
  // HINWEIS: Trennklemme ist im Betrieb geschlossen und wird als Leiter behandelt (gleiche Leitungs-
  // nummer beiderseits üblich); geöffnet trennt sie (Messen/Prüfen) – nicht abgebildet.
  terminalDisconnect: bridgedHint,
  terminalPE: bridged,
  terminalN: bridged,
  // Sicherungsklemme: Sicherung zwischen Ober- und Unterseite → Durchgang, keine Brücke.
  terminalFuse: pass,
  // Steckverbinder: Stift und Buchse sind getrennte Symbole; die Verbindung Stift–Buchse entsteht
  // erst über das Gegenstück (Kabel/Steckverbindung, M5), nicht im Symbol.
  plugPin: none,
  socketPin: none,
  // Melden/Messen: Verbraucher.
  lamp: none,
  horn: none,
  buzzer: none,
  // HINWEIS: Strommesser/Zähler in Reihe geben das Potenzial physikalisch weiter; als Messgerät hier
  // bewusst ohne Durchgang (Bauart unbekannt: Spannungs- oder Strompfad). Der Strommesser der
  // Bibliothek (`meter.a`) setzt `potentialPaths` ausdrücklich.
  meter: noneHint,
  counter: none,
  // Sensorik: elektronische Sensoren erzeugen ein Schaltsignal aus ihrer Versorgung (3-Leiter: L+,
  // Ausgang, M) – kein Durchgang. HINWEIS: 2-Leiter-Sensoren liegen in Reihe zur Last; Bibliothek kann
  // `potentialPaths` ausdrücklich setzen.
  proximitySensor: noneHint,
  photoelectricSensor: none,
  // HINWEIS: Druck-, Temperatur-, Niveau- und Strömungsschalter sind meist mechanische Kontakte
  // (Durchgang); elektronische Ausführungen mit Versorgung hätten keinen.
  pressureSwitch: passHint,
  temperatureSwitch: passHint,
  levelSwitch: passHint,
  flowSwitch: passHint,
  temperatureSensor: none,
  analogSensor: none,
  encoder: none,
  // SPS: Ein-/Ausgänge sind elektronisch (kein Durchgang).
  plcDigitalInput: none,
  plcDigitalOutput: none,
  plcAnalogInput: none,
  plcAnalogOutput: none,
  // HINWEIS: Relaisausgang ist ein potenzialfreier Kontakt (Durchgang Wurzel → Ausgang), Darstellung
  // in der Bibliothek wie ein Kontakt.
  plcRelayOutput: passHint,
  plcCounterInput: none,
  plcPowerSupply: none,
  // Bauelemente: Verbraucher/Bauelemente ohne Weitergabe.
  resistor: none,
  potentiometer: none,
  capacitor: none,
  diode: none,
  zenerDiode: none,
  lightEmittingDiode: none,
  inductor: none,
  battery: none,
  blackBox: none,
  // M11: Fluid-, Verfahrens- und Gebäudeautomationsarten geben kein Potenzial weiter.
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
// Hilfen
// ---------------------------------------------------------------------------

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byPosition = (a: SymbolConnectionPoint, b: SymbolConnectionPoint): number =>
  a.position.x - b.position.x || a.position.y - b.position.y || cmpStr(a.id, b.id);

function sortPairs(
  pairs: [SymbolConnectionPoint, SymbolConnectionPoint][],
): readonly (readonly [string, string])[] {
  pairs.sort((p, q) => byPosition(p[0], q[0]) || byPosition(p[1], q[1]));
  return Object.freeze(pairs.map(([a, b]) => Object.freeze([a.id, b.id] as const)));
}

/** Paare Oberseite/Unterseite auf gleicher x-Position (je x nach y sortiert, paarweise). */
function verticalPairs(
  top: readonly SymbolConnectionPoint[],
  bottom: readonly SymbolConnectionPoint[],
): [SymbolConnectionPoint, SymbolConnectionPoint][] {
  const out: [SymbolConnectionPoint, SymbolConnectionPoint][] = [];
  const bottomByX = new Map<number, SymbolConnectionPoint[]>();
  for (const c of [...bottom].sort(byPosition)) {
    const list = bottomByX.get(c.position.x) ?? [];
    list.push(c);
    bottomByX.set(c.position.x, list);
  }
  const used = new Map<number, number>();
  for (const t of [...top].sort(byPosition)) {
    const list = bottomByX.get(t.position.x);
    const i = used.get(t.position.x) ?? 0;
    const b = list?.[i];
    if (b === undefined) continue;
    used.set(t.position.x, i + 1);
    out.push([t, b]);
  }
  return out;
}

/**
 * Wechsler/Umschalter: Die Seite mit weniger Anschlüssen trägt die gemeinsamen Anschlüsse (Wurzel).
 * Jeder Anschluss der anderen Seite gehört zur nächstgelegenen Wurzel (kleinster x-Abstand, bei
 * Gleichstand die linke). Ergebnis: Paare [Wurzel, Ausgang].
 */
function changeoverPairs(
  commons: readonly SymbolConnectionPoint[],
  others: readonly SymbolConnectionPoint[],
): [SymbolConnectionPoint, SymbolConnectionPoint][] {
  const roots = [...commons].sort(byPosition);
  const out: [SymbolConnectionPoint, SymbolConnectionPoint][] = [];
  for (const o of [...others].sort(byPosition)) {
    let best: SymbolConnectionPoint | undefined;
    let bestDist = Infinity;
    for (const r of roots) {
      const d = Math.abs(r.position.x - o.position.x);
      if (d < bestDist) {
        best = r;
        bestDist = d;
      }
    }
    if (best !== undefined) out.push([best, o]);
  }
  return out;
}

/** Klemmenebenen: Spalten gleicher x-Position mit Ober- und Unterseite (z. B. Doppelstockklemme). */
function terminalLevels(def: SymbolDefinition): readonly (readonly string[])[] {
  const conns = def.connections;
  if (conns.length < 2) return [];
  const all = Object.freeze([Object.freeze(conns.map((c) => c.id))]);
  const columns = new Map<number, SymbolConnectionPoint[]>();
  for (const c of conns) {
    if (c.direction !== 'up' && c.direction !== 'down') return all;
    const list = columns.get(c.position.x) ?? [];
    list.push(c);
    columns.set(c.position.x, list);
  }
  if (columns.size < 2) return all;
  const groups: (readonly string[])[] = [];
  for (const x of [...columns.keys()].sort((a, b) => a - b)) {
    const list = columns.get(x) ?? [];
    const hasTop = list.some((c) => c.direction === 'up');
    const hasBottom = list.some((c) => c.direction === 'down');
    // Eine Spalte ohne Gegenseite ist keine eigene Ebene → Standard: alles eine Gruppe.
    if (!hasTop || !hasBottom) return all;
    groups.push(Object.freeze([...list].sort(byPosition).map((c) => c.id)));
  }
  return Object.freeze(groups);
}

// ---------------------------------------------------------------------------
// Auflösung (mit Zwischenspeicher je Definitionsobjekt; Definitionen sind unveränderlich)
// ---------------------------------------------------------------------------

const bridgedCache = new WeakMap<SymbolDefinition, readonly (readonly string[])[]>();
const pathCache = new WeakMap<SymbolDefinition, readonly (readonly [string, string])[]>();
const EMPTY: readonly never[] = Object.freeze([]);

/**
 * Galvanisch verbundene Anschlussgruppen eines Symbols.
 * - Feld `bridgedConnections` gesetzt → dieses.
 * - Sonst Funktionen mit Verhalten `bridged` (Klemmen außer Sicherungsklemme): alle Anschlüsse eine
 *   Gruppe. Ausnahme Mehrebenen-Klemme: Bilden die Anschlüsse ≥ 2 Spalten (gleiche x-Position) mit je
 *   Ober- und Unterseite, ist jede Spalte eine eigene Gruppe (Ebenen einer Doppelstockklemme sind
 *   gegeneinander isoliert).
 * - Sonst keine Gruppen. Stift/Buchse (`plugPin`/`socketPin`) brücken nie.
 */
export const resolveBridgedConnections: ResolveBridgedConnections = (def) => {
  if (def.bridgedConnections !== undefined) return def.bridgedConnections;
  const known = bridgedCache.get(def);
  if (known !== undefined) return known;
  const rule = PotentialPathRules[def.functionKind];
  const result = rule.behavior === 'bridged' ? terminalLevels(def) : EMPTY;
  bridgedCache.set(def, result);
  return result;
};

/**
 * Potenzialdurchgänge eines Symbols.
 * - Feld `potentialPaths` gesetzt → dieses.
 * - Sonst nur für Funktionen mit Verhalten `passThrough`: Anschlüsse mit Richtung `up` (Oberseite)
 *   und `down` (Unterseite).
 *   - Gleich viele oben wie unten: Paare auf gleicher x-Position (Paar = [oben, unten]).
 *   - Ungleich viele (Wechsler, Umschalter, Wahlschalter mit mehreren Stellungen): die Seite mit
 *     weniger Anschlüssen ist die Wurzel; jeder Anschluss der anderen Seite bildet mit der
 *     nächstgelegenen Wurzel ein Paar.
 *   Paare sind immer [Quelle, Ziel] = [oben (`up`), unten (`down`)]; die Weitergabe ist gerichtet
 *   (ADR 0019, Nachtrag M3).
 *   Anschlüsse mit Richtung `left`/`right` bleiben ohne Durchgang.
 * - Sortiert nach Lage des ersten, dann des zweiten Anschlusses (unabhängig von der Reihenfolge der
 *   Anschlüsse in der Definition).
 */
export const resolvePotentialPaths: ResolvePotentialPaths = (def) => {
  if (def.potentialPaths !== undefined) return def.potentialPaths;
  const known = pathCache.get(def);
  if (known !== undefined) return known;
  let result: readonly (readonly [string, string])[] = EMPTY;
  if (PotentialPathRules[def.functionKind].behavior === 'passThrough') {
    const top = def.connections.filter((c) => c.direction === 'up');
    const bottom = def.connections.filter((c) => c.direction === 'down');
    if (top.length > 0 && bottom.length > 0) {
      const pairs =
        top.length === bottom.length
          ? verticalPairs(top, bottom)
          : top.length < bottom.length
            ? changeoverPairs(top, bottom)
            : changeoverPairs(bottom, top).map(
                ([root, out]): [SymbolConnectionPoint, SymbolConnectionPoint] => [out, root],
              );
      result = pairs.length === 0 ? EMPTY : sortPairs(pairs);
    }
  }
  pathCache.set(def, result);
  return result;
};
