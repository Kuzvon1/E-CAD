/**
 * Kanäle zu Bildern, Drucken und Bibliotheken (M15, contracts/outputModel.ts). Bis zu ihrer Aufgabe antworten sie
 * mit `notAvailable` und lesen die Anfrage nicht.
 */
// M15: T5 – Handler und strenge Prüfer je Kanal.
import { ecadError, err, ok } from '@ecad/core';
import {
  ImageIpcInvokeChannels,
  LibraryIpcInvokeChannels,
  PrintIpcInvokeChannels,
  type EcadResult,
  type OutputIpcInvokeChannel,
  type OutputIpcInvokeMap,
  type OutputIpcRequestValidators,
} from '@ecad/core/contracts';

export type OutputIpcHandlers = {
  readonly [C in OutputIpcInvokeChannel]: (
    request: OutputIpcInvokeMap[C]['request'],
  ) => Promise<EcadResult<OutputIpcInvokeMap[C]['response']>>;
};

export const outputChannels: readonly OutputIpcInvokeChannel[] = [
  ...Object.values(ImageIpcInvokeChannels),
  ...Object.values(PrintIpcInvokeChannels),
  ...Object.values(LibraryIpcInvokeChannels),
];

const notAvailable = (): Promise<EcadResult<never>> =>
  Promise.resolve(err(ecadError('VALIDATION_FAILED', { reason: 'notAvailable' }, 'not available')));

export const outputPlaceholderHandlers = Object.fromEntries(
  outputChannels.map((channel) => [channel, notAvailable]),
) as unknown as OutputIpcHandlers;

/** Der Platzhalter reicht nichts weiter. */
export const outputPlaceholderValidators = Object.fromEntries(
  outputChannels.map((channel) => [channel, () => ok(undefined)]),
) as unknown as OutputIpcRequestValidators;
