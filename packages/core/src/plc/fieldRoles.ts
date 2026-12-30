import type { PlcFieldRoleTable, PlcSignalType } from '../contracts/plc';

/**
 * Welche Symbolfunktion als Sensor/Aktor zu welcher Signalart passt (ADR 0041). `null` = zählt nicht als
 * Feldgerät; die Suche läuft an solchen Anschlüssen weiter. HINWEIS markiert Einstufungen, die fachlich offen
 * sind (Vorschlag, vom Anwender zu bestätigen).
 */

const digitalIn: readonly PlcSignalType[] = Object.freeze(['digitalInput']);
const analogIn: readonly PlcSignalType[] = Object.freeze(['analogInput']);
const digitalOut: readonly PlcSignalType[] = Object.freeze(['digitalOutput']);
const valve: readonly PlcSignalType[] = Object.freeze(['digitalOutput', 'analogOutput']);
const converter: readonly PlcSignalType[] = Object.freeze([
  'digitalInput',
  'digitalOutput',
  'analogInput',
  'analogOutput',
]);

export const PlcFieldRoles: PlcFieldRoleTable = Object.freeze({
  // Potenzial/Grafik
  earth: null,
  protectiveEarth: null,
  functionalEarth: null,
  chassis: null,
  shield: null,
  graphic: null,
  // Antriebe/Spulen
  coil: digitalOut,
  contactorCoil: digitalOut,
  relayCoil: digitalOut,
  timeRelayOnDelayCoil: digitalOut,
  timeRelayOffDelayCoil: digitalOut,
  latchingRelayCoil: digitalOut,
  // Auslöseelement eines Schutzorgans, keine ansteuerbare Spule.
  thermalTrip: null,
  solenoidValveCoil: valve,
  // Hilfskontakte
  contactNO: digitalIn,
  contactNC: digitalIn,
  contactCO: digitalIn,
  contactNOEarly: digitalIn,
  contactNCLate: digitalIn,
  contactNOOnDelay: digitalIn,
  contactNCOnDelay: digitalIn,
  contactNOOffDelay: digitalIn,
  contactNCOffDelay: digitalIn,
  // Hauptkontakt
  powerContactNO: null,
  // Meldekontakt des Überlastschutzes, ein Hilfskontakt.
  thermalContactNC: digitalIn,
  thermalContactNO: digitalIn,
  // Handbetätigt
  pushbuttonNO: digitalIn,
  pushbuttonNC: digitalIn,
  pushbuttonCO: digitalIn,
  // HINWEIS: Not-Halt gehört in eine Sicherheitsschaltung; an einem Eingang steht meist nur die Rückmeldung.
  emergencyStop: digitalIn,
  selectorSwitch: digitalIn,
  keySwitch: digitalIn,
  footSwitch: digitalIn,
  positionSwitchNO: digitalIn,
  positionSwitchNC: digitalIn,
  // HINWEIS: kann auch ein Schalter im Leistungskreis sein; als Steuerschalter gewertet.
  rotarySwitch: digitalIn,
  // HINWEIS: Haupt- und Lasttrennschalter schalten den Leistungskreis (wie Hauptkontakte), darum kein Feldgerät.
  mainSwitch: null,
  loadBreakSwitch: null,
  // Schutz
  fuse: null,
  fuseDisconnector: null,
  circuitBreaker: null,
  residualCurrentDevice: null,
  residualCurrentBreakerOvercurrent: null,
  motorProtectiveSwitch: null,
  overloadRelay: null,
  surgeProtector: null,
  // Maschinen: werden über Schaltgeräte angesteuert.
  // HINWEIS: Kleine Lüfter oder Heizungen können direkt am Ausgang hängen.
  motor: null,
  generator: null,
  fan: null,
  pump: null,
  heater: null,
  // Umformer
  transformer: null,
  autotransformer: null,
  currentTransformer: null,
  powerSupply: null,
  rectifier: null,
  frequencyConverter: converter,
  // Klemmen/Steckverbinder
  terminal: null,
  terminalDisconnect: null,
  terminalPE: null,
  terminalN: null,
  terminalFuse: null,
  plugPin: null,
  socketPin: null,
  // Melden/Messen
  lamp: digitalOut,
  horn: digitalOut,
  buzzer: digitalOut,
  // HINWEIS: Ein Anzeigeinstrument kann an einem Analogausgang, ein Impulszähler an einem Digitalausgang hängen.
  meter: null,
  counter: null,
  // Sensorik
  proximitySensor: digitalIn,
  photoelectricSensor: digitalIn,
  pressureSwitch: digitalIn,
  temperatureSwitch: digitalIn,
  levelSwitch: digitalIn,
  flowSwitch: digitalIn,
  // HINWEIS: Widerstandsfühler brauchen eine passende Eingangsart; die Signalart bleibt „Analogeingang“.
  temperatureSensor: analogIn,
  analogSensor: analogIn,
  // HINWEIS: Impulsgeber hängen an digitalen oder Zählereingängen; Absolutwertgeber mit Bus zählen nicht.
  encoder: digitalIn,
  // SPS
  plcDigitalInput: null,
  plcDigitalOutput: null,
  plcAnalogInput: null,
  plcAnalogOutput: null,
  plcRelayOutput: null,
  plcCounterInput: null,
  plcPowerSupply: null,
  // Bauelemente
  resistor: null,
  // HINWEIS: als Sollwertgeber an einem Analogeingang denkbar.
  potentiometer: null,
  capacitor: null,
  diode: null,
  zenerDiode: null,
  lightEmittingDiode: null,
  inductor: null,
  battery: null,
  // Sonstiges: ohne eindeutige Funktion.
  blackBox: null,
  // M11: keine SPS-Rolle (Busteilnehmer hängen nicht an SPS-Kanälen).
  fluidCylinder: null,
  fluidMotor: null,
  fluidPump: null,
  fluidCompressor: null,
  fluidDirectionalValve: null,
  fluidPressureValve: null,
  fluidFlowValve: null,
  fluidCheckValve: null,
  fluidShutoffValve: null,
  fluidAccumulator: null,
  fluidConditioner: null,
  fluidGauge: null,
  fluidPort: null,
  processVessel: null,
  processHeatExchanger: null,
  processMachine: null,
  processValve: null,
  processInstrument: null,
  buildingBusSupply: null,
  buildingBusCoupler: null,
  buildingBusGateway: null,
  buildingBusSensor: null,
  buildingBusActuator: null,
});
