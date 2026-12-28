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

/**
 * Ruft `onChange` bei jeder Einstellungsänderung aus Main auf und einmal mit dem Stand beim Anmelden: Eine
 * Änderung zwischen dem Start des Fensters und der Anmeldung (Sprache im Menü) ginge sonst verloren.
 */
export function useSettingsChanged(api: EcadApi, onChange: (settings: AppSettings) => void): void {
  useEffect(() => {
    let active = true;
    const unsubscribe = api.settings.onChanged(onChange);
    void api.settings.get().then((result) => {
      if (active && result.ok) onChange(result.value);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api, onChange]);
}
