import type { EcadResult } from '../contracts/errors';
import {
  PlcLimits,
  PlcSignalTypeInfo,
  type FormatPlcAddress,
  type ParsedPlcAddress,
  type ParsePlcAddress,
  type PlcAddressArea,
  type PlcAddressStyle,
} from '../contracts/plc';
import { ecadError, err, ok } from '../result';

/**
 * E/A-Adressen in Text und zurück (ADR 0040). Gespeichert wird nur `{ byte, bit }`; die Schreibweise ist reine
 * Anzeige. Wortadressen zählen Bytes.
 */

/** Bereichskennung je Schreibweise; `iec` steht zusätzlich `%` voran und `X` bei Bitadressen. */
const AreaLetters: Readonly<Record<PlcAddressStyle, Readonly<Record<PlcAddressArea, string>>>> = {
  iec: { input: 'I', output: 'Q' },
  german: { input: 'E', output: 'A' },
  international: { input: 'I', output: 'Q' },
};

export const formatPlcAddress: FormatPlcAddress = (signalType, address, style) => {
  if (address === null) return '';
  const { area, bits } = PlcSignalTypeInfo[signalType];
  const word = bits === 16;
  const prefix =
    style === 'iec'
      ? `%${AreaLetters.iec[area]}${word ? 'W' : 'X'}`
      : `${AreaLetters[style][area]}${word ? 'W' : ''}`;
  return word
    ? `${prefix}${String(address.byte)}`
    : `${prefix}${String(address.byte)}.${String(address.bit ?? 0)}`;
};

/** Gruppen: Bereich, Breitenkennung, Byte, Bit. Die Eingabe ist bereits großgeschrieben und ohne Leerzeichen. */
const IecPattern = /^%([IQ])([XW]?)([0-9]+)(?:\.([0-9]+))?$/;
const ShortPattern = /^([EAIQ])(W?)([0-9]+)(?:\.([0-9]+))?$/;

function failure(reason: 'syntax' | 'bitRange' | 'byteRange'): EcadResult<never> {
  return err(ecadError('VALIDATION_FAILED', { reason }, `invalid plc address: ${reason}`));
}

export const parsePlcAddress: ParsePlcAddress = (text): EcadResult<ParsedPlcAddress> => {
  const compact = text.replace(/\s+/g, '').toUpperCase();
  const match = IecPattern.exec(compact) ?? ShortPattern.exec(compact);
  if (match === null) return failure('syntax');
  const [, letter = '', width = '', byteText = '', bitText] = match;
  const word = width === 'W';
  // Bitadressen brauchen das Bit, Wortadressen haben keines.
  if (word === (bitText !== undefined)) return failure('syntax');
  const byte = Number(byteText);
  // Ein Wort belegt zwei Bytes
  if (byte > PlcLimits.maxByteAddress - (word ? 1 : 0)) return failure('byteRange');
  const bit = bitText === undefined ? null : Number(bitText);
  if (bit !== null && bit > 7) return failure('bitRange');
  return ok({
    area: letter === 'A' || letter === 'Q' ? 'output' : 'input',
    bits: word ? 16 : 1,
    address: { byte, bit },
  });
};
