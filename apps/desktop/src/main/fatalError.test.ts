import type { LogContext, Logger } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createFatalErrorHandler } from './fatalError';

function setup(showError: () => void = () => undefined) {
  const errors: { message: string; context?: LogContext }[] = [];
  const logger: Logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: (message, context) => {
      errors.push({ message, ...(context === undefined ? {} : { context }) });
    },
    child: () => logger,
  };
  const exit = vi.fn<(code: number) => void>();
  const shown = vi.fn(showError);
  return {
    handler: createFatalErrorHandler({ logger, showError: shown, exit }),
    errors,
    exit,
    shown,
  };
}

describe('createFatalErrorHandler', () => {
  it('protokolliert, zeigt den Dialog und beendet mit Code 1', () => {
    const { handler, errors, exit, shown } = setup();
    handler(new Error('boom'));
    expect(errors[0]?.message).toBe('uncaught exception');
    expect(shown).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('beendet auch, wenn der Dialog selbst fehlschlägt', () => {
    const { handler, errors, exit } = setup(() => {
      throw new Error('no dialog');
    });
    handler(new Error('boom'));
    expect(errors.map((e) => e.message)).toContain('could not show fatal error dialog');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('zeigt bei Folgefehlern keinen zweiten Dialog', () => {
    const { handler, shown, exit } = setup();
    handler(new Error('a'));
    handler(new Error('b'));
    expect(shown).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
