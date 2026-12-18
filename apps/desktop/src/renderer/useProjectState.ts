import { useEffect, useState } from 'react';
import type { AppSettings, EcadApi, ProjectState } from '@ecad/core/contracts';

/** Hält den Projektzustand aus Main aktuell (Startwert per getState, danach Events). */
export function useProjectState(api: EcadApi): ProjectState {
  const [state, setState] = useState<ProjectState>({ status: 'none' });
  useEffect(() => {
    let active = true;
    const unsubscribe = api.project.onStateChanged((next) => {
      setState(next);
    });
    void api.project.getState().then((result) => {
      if (active && result.ok) setState(result.value);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api]);
  return state;
}

/** Ruft `onChange` bei jeder Einstellungsänderung aus Main auf. */
export function useSettingsChanged(api: EcadApi, onChange: (settings: AppSettings) => void): void {
  useEffect(() => api.settings.onChanged(onChange), [api, onChange]);
}
