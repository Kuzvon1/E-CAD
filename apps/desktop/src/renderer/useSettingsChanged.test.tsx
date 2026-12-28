// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { AppSettings, EcadApi } from '@ecad/core/contracts';
import { useSettingsChanged } from './useProjectState';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useSettingsChanged (Rückläufer M12: Sprache direkt nach dem Start)', () => {
  it('holt eine Änderung nach, die vor der Anmeldung lag', async () => {
    const changed = { language: 'en' } as AppSettings;
    const api = {
      settings: {
        onChanged: () => () => undefined,
        get: () => Promise.resolve({ ok: true, value: changed }),
      },
    } as unknown as EcadApi;
    const onChange = vi.fn();
    function Probe() {
      useSettingsChanged(api, onChange);
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(async () => {
      root.render(<Probe />);
      await Promise.resolve();
    });
    expect(onChange).toHaveBeenCalledWith(changed);
    act(() => {
      root.unmount();
    });
  });
});
