import { FunctionKinds } from '../contracts/device';
import type {
  ContactKind,
  FunctionCategory,
  FunctionDefinition,
  FunctionDefinitionTable,
  FunctionKind,
} from '../contracts/device';

/**
 * Funktionsdefinitionen: Zuordnung jeder Symbolfunktion zu Kategorie, Rolle und Kennbuchstaben.
 *
 * Quelle der Systematik: IEC 81346-2 / DIN EN 81346-2 (Klassifizierung nach Zweck, Ein- und
 * Zweibuchstaben-Kennbuchstaben) sowie die verbreitete Einbuchstaben-Praxis aus der Zeit vor 81346
 * (K Schütz/Relais, Q Leistungsschalter, F Schutz, S Schalter/Taster, B Sensor, M Motor,
 * T Transformator, G Versorgung, H Melder, X Klemme, P Messgerät, R Widerstand, C Kondensator,
 * V Halbleiter). Die Tabelle ist ein eigener, begründeter VORSCHLAG in eigenen Worten und gibt
 * keine Normtabelle wieder; der Anwender kann jeden Code überschreiben.
 *
 * HINWEIS (nicht belegt, bewusst als Vorschlag): Die Zweibuchstaben-Codes sind an der aktuellen
 * Klassifizierung orientiert, aber nicht gegen den Normtext geprüft. Besonders unsicher sind die
 * Codes für Sensorik (BB…BT), Meldeeinrichtungen (PF/PB) und SPS-Kanäle (KF), weil dort
 * Projektkonventionen stark abweichen.
 */

interface Row {
  readonly category: FunctionCategory;
  readonly device?: boolean;
  readonly main?: boolean;
  readonly contact?: ContactKind;
  readonly one: string;
  readonly two: string;
}

const row = (
  category: FunctionCategory,
  one: string,
  two: string,
  opts: { main?: boolean; contact?: ContactKind; device?: boolean } = {},
): Row => ({
  category,
  one,
  two,
  device: opts.device ?? true,
  main: opts.main ?? false,
  ...(opts.contact !== undefined ? { contact: opts.contact } : {}),
});

const noDevice = (category: FunctionCategory, one: string, two: string): Row =>
  row(category, one, two, { device: false });

const rows: Readonly<Record<FunctionKind, Row>> = {
  // Potenzial/Grafik. Kein Betriebsmittel; die Buchstaben sind nur Platzhalter ohne Verwendung.
  earth: noDevice('potential', 'E', 'EA'),
  protectiveEarth: noDevice('potential', 'E', 'EB'),
  functionalEarth: noDevice('potential', 'E', 'EC'),
  chassis: noDevice('potential', 'E', 'ED'),
  shield: noDevice('potential', 'E', 'EE'),
  graphic: noDevice('other', 'X', 'XX'),
  // Antriebe/Spulen (Hauptsymbol des Betriebsmittels)
  coil: row('actuator', 'K', 'KF', { main: true }),
  contactorCoil: row('actuator', 'K', 'QA', { main: true }),
  relayCoil: row('actuator', 'K', 'KF', { main: true }),
  timeRelayOnDelayCoil: row('actuator', 'K', 'KF', { main: true }),
  timeRelayOffDelayCoil: row('actuator', 'K', 'KF', { main: true }),
  latchingRelayCoil: row('actuator', 'K', 'KF', { main: true }),
  thermalTrip: row('actuator', 'F', 'FC', { main: true }),
  solenoidValveCoil: row('actuator', 'Y', 'QM', { main: true }),
  // Kontakte (Nebensymbole; Buchstabe wie das zugehörige Betriebsmittel, hier nur Vorgabe)
  contactNO: row('contact', 'K', 'KF', { contact: 'NO' }),
  contactNC: row('contact', 'K', 'KF', { contact: 'NC' }),
  contactCO: row('contact', 'K', 'KF', { contact: 'CO' }),
  contactNOEarly: row('contact', 'K', 'KF', { contact: 'NO' }),
  contactNCLate: row('contact', 'K', 'KF', { contact: 'NC' }),
  contactNOOnDelay: row('contact', 'K', 'KF', { contact: 'NO' }),
  contactNCOnDelay: row('contact', 'K', 'KF', { contact: 'NC' }),
  contactNOOffDelay: row('contact', 'K', 'KF', { contact: 'NO' }),
  contactNCOffDelay: row('contact', 'K', 'KF', { contact: 'NC' }),
  powerContactNO: row('contact', 'K', 'QA', { contact: 'NO' }),
  thermalContactNC: row('contact', 'F', 'FC', { contact: 'NC' }),
  // Handbetätigt
  pushbuttonNO: row('manualSwitch', 'S', 'SF', { main: true, contact: 'NO' }),
  pushbuttonNC: row('manualSwitch', 'S', 'SF', { main: true, contact: 'NC' }),
  pushbuttonCO: row('manualSwitch', 'S', 'SF', { main: true, contact: 'CO' }),
  emergencyStop: row('manualSwitch', 'S', 'SF', { main: true, contact: 'NC' }),
  selectorSwitch: row('manualSwitch', 'S', 'SF', { main: true }),
  keySwitch: row('manualSwitch', 'S', 'SF', { main: true }),
  footSwitch: row('manualSwitch', 'S', 'SF', { main: true, contact: 'NO' }),
  positionSwitchNO: row('sensor', 'B', 'BG', { main: true, contact: 'NO' }),
  positionSwitchNC: row('sensor', 'B', 'BG', { main: true, contact: 'NC' }),
  rotarySwitch: row('manualSwitch', 'S', 'SF', { main: true }),
  mainSwitch: row('manualSwitch', 'Q', 'QB', { main: true }),
  loadBreakSwitch: row('manualSwitch', 'Q', 'QB', { main: true }),
  // Schutz
  // Vom Reviewer anhand IEC 81346-2:2019 korrigiert (Anwender-Gegenprüfung offen):
  // FA Überspannungsschutz, FB Fehlerstromschutz (RCD, RCBO), FC Überstromschutz
  // (Sicherung, Sicherungstrenner, Leitungsschutzschalter, Überlast).
  fuse: row('protection', 'F', 'FC', { main: true }),
  fuseDisconnector: row('protection', 'F', 'FC', { main: true }),
  circuitBreaker: row('protection', 'Q', 'FC', { main: true }),
  residualCurrentDevice: row('protection', 'F', 'FB', { main: true }),
  residualCurrentBreakerOvercurrent: row('protection', 'F', 'FB', { main: true }),
  motorProtectiveSwitch: row('protection', 'Q', 'QA', { main: true }),
  overloadRelay: row('protection', 'F', 'FC', { main: true }),
  surgeProtector: row('protection', 'F', 'FA', { main: true }),
  // Maschinen
  motor: row('machine', 'M', 'MA', { main: true }),
  generator: row('machine', 'G', 'GA', { main: true }),
  fan: row('machine', 'M', 'MB', { main: true }),
  pump: row('machine', 'M', 'MB', { main: true }),
  heater: row('machine', 'E', 'EB', { main: true }),
  // Umformer
  transformer: row('transformer', 'T', 'TA', { main: true }),
  autotransformer: row('transformer', 'T', 'TA', { main: true }),
  // Stromwandler ist ein Wandler (T), kein Sensor: eigener T-Code, damit BE nur beim Lichtschranken-Sensor bleibt.
  currentTransformer: row('transformer', 'T', 'TD', { main: true }),
  powerSupply: row('transformer', 'G', 'GB', { main: true }),
  rectifier: row('transformer', 'T', 'TB', { main: true }),
  frequencyConverter: row('transformer', 'T', 'TC', { main: true }),
  // Klemmen/Steckverbinder
  terminal: row('terminal', 'X', 'XA', { main: true }),
  terminalDisconnect: row('terminal', 'X', 'XA', { main: true }),
  terminalPE: row('terminal', 'X', 'XA', { main: true }),
  terminalN: row('terminal', 'X', 'XA', { main: true }),
  terminalFuse: row('terminal', 'X', 'XA', { main: true }),
  plugPin: row('terminal', 'X', 'XD', { main: true }),
  socketPin: row('terminal', 'X', 'XD', { main: true }),
  // Melden/Messen
  lamp: row('signaling', 'H', 'PF', { main: true }),
  horn: row('signaling', 'H', 'PF', { main: true }),
  buzzer: row('signaling', 'H', 'PF', { main: true }),
  meter: row('signaling', 'P', 'PA', { main: true }),
  counter: row('signaling', 'P', 'PB', { main: true }),
  // Sensorik
  proximitySensor: row('sensor', 'B', 'BG', { main: true, contact: 'NO' }),
  photoelectricSensor: row('sensor', 'B', 'BE', { main: true, contact: 'NO' }),
  pressureSwitch: row('sensor', 'B', 'BP', { main: true, contact: 'NO' }),
  temperatureSwitch: row('sensor', 'B', 'BT', { main: true, contact: 'NO' }),
  levelSwitch: row('sensor', 'B', 'BL', { main: true, contact: 'NO' }),
  flowSwitch: row('sensor', 'B', 'BF', { main: true, contact: 'NO' }),
  temperatureSensor: row('sensor', 'B', 'BT', { main: true }),
  analogSensor: row('sensor', 'B', 'BB', { main: true }),
  encoder: row('sensor', 'B', 'BQ', { main: true }),
  // SPS
  plcDigitalInput: row('plc', 'A', 'KF', { main: true }),
  plcDigitalOutput: row('plc', 'A', 'KF', { main: true }),
  plcAnalogInput: row('plc', 'A', 'KF', { main: true }),
  plcAnalogOutput: row('plc', 'A', 'KF', { main: true }),
  plcRelayOutput: row('plc', 'A', 'KF', { main: true }),
  plcCounterInput: row('plc', 'A', 'KF', { main: true }),
  plcPowerSupply: row('plc', 'G', 'GB', { main: true }),
  // Bauelemente
  resistor: row('passive', 'R', 'RA', { main: true }),
  potentiometer: row('passive', 'R', 'RB', { main: true }),
  capacitor: row('passive', 'C', 'CA', { main: true }),
  diode: row('passive', 'V', 'VA', { main: true }),
  zenerDiode: row('passive', 'V', 'VA', { main: true }),
  // LED: Halbleiter-Buchstabe V, daher auch Zweibuchstabencode aus der V-Reihe (nicht PF wie Meldeleuchte).
  lightEmittingDiode: row('passive', 'V', 'VB', { main: true }),
  inductor: row('passive', 'L', 'LA', { main: true }),
  battery: row('passive', 'G', 'GC', { main: true }),
  // Sonstiges
  blackBox: row('other', 'A', 'UA', { main: true }),
};

function build(): FunctionDefinitionTable {
  const out = {} as Record<FunctionKind, FunctionDefinition>;
  for (const kind of FunctionKinds) {
    const r = rows[kind];
    out[kind] = {
      kind,
      category: r.category,
      requiresDevice: r.device ?? true,
      isMainFunction: r.main ?? false,
      contactKind: r.contact ?? null,
      letterCodes: { singleLetter: r.one, twoLetter: r.two },
      labelKey: `functions.${kind}`,
    };
  }
  return Object.freeze(out);
}

/**
 * Tabelle für ALLE `FunctionKinds` (Vorschlag der Kennbuchstaben, siehe Dateikopf). */
export const FunctionDefinitions: FunctionDefinitionTable = build();
