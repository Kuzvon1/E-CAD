import type { PlcChannelInput, PlcModulePreset, PlcSignalType } from '../contracts/plc';

/**
 * Herstellerneutrale Vorlagen zum Anlegen einer Baugruppe (ADR 0039). Sie werden nicht im Projekt gespeichert.
 * Adressen vergibt der Befehl (`startBytes`), Kanalnamen zählen ab `0`.
 */

function channels(
  count: number,
  signalType: PlcSignalType,
  signal: string,
  terminals: (index: number) => readonly string[],
): readonly PlcChannelInput[] {
  return Object.freeze(
    Array.from({ length: count }, (_, i) =>
      Object.freeze({
        name: String(i),
        signalType,
        address: null,
        tagName: '',
        comment: '',
        signal,
        terminals: Object.freeze(terminals(i)),
      }),
    ),
  );
}

function preset(key: string, typeLabel: string, list: readonly PlcChannelInput[]): PlcModulePreset {
  return Object.freeze({ key, labelKey: `plc.presets.${key}`, typeLabel, channels: list });
}

/** Ein Anschluss je Kanal: `1`, `2`, … */
const single = (i: number): readonly string[] => [String(i + 1)];
/** Zwei Anschlüsse je Analogkanal: `1+`, `1-`. */
const pair = (i: number): readonly string[] => [`${String(i + 1)}+`, `${String(i + 1)}-`];
/** Potenzialfreier Schließer je Relaiskanal: `13`/`14`, `23`/`24`, … */
const contact = (i: number): readonly string[] => [`${String(i + 1)}3`, `${String(i + 1)}4`];
/**
 * Potenzialfreier Wechsler je Relaiskanal: Wurzel `11`, Öffner `12`, Schließer `14`. Reihenfolge wie die
 * Anschlüsse eines Kanals im Symbol (von links nach rechts: Öffner, Wurzel, Schließer).
 */
const changeover = (i: number): readonly string[] =>
  [2, 1, 4].map((n) => `${String(i + 1)}${String(n)}`);

const digitalIn = (n: number): PlcModulePreset =>
  preset(
    `di${String(n)}`,
    `Digitaleingabe ${String(n)} × 24 V DC`,
    channels(n, 'digitalInput', '24 V DC', single),
  );
const digitalOut = (n: number): PlcModulePreset =>
  preset(
    `do${String(n)}`,
    `Digitalausgabe ${String(n)} × 24 V DC`,
    channels(n, 'digitalOutput', '24 V DC', single),
  );
const analog = (
  keyPrefix: string,
  label: string,
  signalType: PlcSignalType,
  n: number,
  keySuffix: string,
  signal: string,
): PlcModulePreset =>
  preset(
    `${keyPrefix}${String(n)}${keySuffix}`,
    `${label} ${String(n)} × ${signal}`,
    channels(n, signalType, signal, pair),
  );

export const PlcModulePresets: readonly PlcModulePreset[] = Object.freeze([
  preset('cpu', 'Zentralbaugruppe', Object.freeze([])),
  digitalIn(8),
  digitalIn(16),
  digitalOut(8),
  digitalOut(16),
  preset('relay8', 'Relaisausgabe 8 × Schließer', channels(8, 'digitalOutput', '', contact)),
  preset('relayCo4', 'Relaisausgabe 4 × Wechsler', channels(4, 'digitalOutput', '', changeover)),
  analog('ai', 'Analogeingabe', 'analogInput', 2, 'Current', '4–20 mA'),
  analog('ai', 'Analogeingabe', 'analogInput', 4, 'Current', '4–20 mA'),
  analog('ai', 'Analogeingabe', 'analogInput', 2, 'Voltage', '0–10 V'),
  analog('ai', 'Analogeingabe', 'analogInput', 4, 'Voltage', '0–10 V'),
  analog('ao', 'Analogausgabe', 'analogOutput', 2, 'Current', '4–20 mA'),
  analog('ao', 'Analogausgabe', 'analogOutput', 2, 'Voltage', '0–10 V'),
]);
