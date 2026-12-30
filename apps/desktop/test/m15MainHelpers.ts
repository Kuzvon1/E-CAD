/** Gemeinsames für die Tests m15Main*. */
import { createMemorySink, createLogger } from '../src/main/logging/logger';
import type { EcadResult } from '@ecad/core/contracts';

export const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'm15' });

export function value<T>(result: EcadResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

export const reasonOf = (result: EcadResult<unknown>): unknown =>
  result.ok ? 'ok' : (result.error.params?.['reason'] ?? result.error.code);
