import { IpcLimits, type Logger, type RendererLogRequest } from '@ecad/core/contracts';

/**
 * Nimmt validierte Renderer-Logeinträge entgegen und begrenzt die Rate
 * (`IpcLimits.logRatePerSecond`); überzählige Einträge werden verworfen und einmal pro Sekunde
 * als Warnung gemeldet.
 */
export function createRendererLogForwarder(
  logger: Logger,
  now: () => number = Date.now,
): (request: RendererLogRequest) => void {
  const rendererLogger = logger.child('renderer');
  let windowStart = 0;
  let count = 0;
  let dropped = 0;
  return (request) => {
    const t = now();
    if (t - windowStart >= 1000) {
      if (dropped > 0) {
        logger.warn('renderer log rate limit exceeded', { dropped });
      }
      windowStart = t;
      count = 0;
      dropped = 0;
    }
    if (count >= IpcLimits.logRatePerSecond) {
      dropped += 1;
      return;
    }
    count += 1;
    rendererLogger[request.level](request.message, request.context);
  };
}
