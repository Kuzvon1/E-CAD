import type { ProjectState } from '@ecad/core/contracts';

/** Fenstertitel: `<Dateiname oder Projektname>[*] – ECAD Studio`; ohne Projekt nur der App-Name. */
export function formatWindowTitle(state: ProjectState, appTitle: string): string {
  if (state.status === 'none') return appTitle;
  const name = state.fileName ?? state.info.name;
  return `${name}${state.isDirty ? '*' : ''} – ${appTitle}`;
}
