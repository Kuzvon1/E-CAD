import {
  canonicalJson,
  removeProjectProperty,
  setArticleSettings,
  setCabinetSettings,
  setProjectProperty,
  updateSettings,
  ecadError,
} from '@ecad/core';
import type { Command, DocumentState, EcadError } from '@ecad/core/contracts';
import type { ProjectDialogResult } from './ProjectDialog';

/**
 * Befehle für die geänderten Werte des Projektdialogs. Verglichen wird kanonisch: die Feldreihenfolge in
 * der Datei ist eine andere als die des Dialogs, unveränderte Werte erzeugen keinen Undo-Schritt.
 */
export function projectCommands(state: DocumentState, result: ProjectDialogResult): Command[] {
  const same = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);
  const commands: Command[] = [];
  for (const [key, value] of Object.entries(result.properties)) {
    if (state.properties.get(key)?.value !== value) commands.push(setProjectProperty(key, value));
  }
  for (const key of state.properties.keys()) {
    if (!(key in result.properties)) commands.push(removeProjectProperty(key));
  }
  const changed = Object.fromEntries(
    Object.entries(result.settings).filter(
      ([key, value]) => !same(state.settings[key as keyof typeof state.settings], value),
    ),
  );
  if (Object.keys(changed).length > 0) commands.push(updateSettings(changed));
  if (result.articles !== undefined && !same(state.settings.articles, result.articles)) {
    commands.push(setArticleSettings(result.articles));
  }
  if (result.cabinet !== undefined && !same(state.settings.cabinet, result.cabinet)) {
    commands.push(setCabinetSettings(result.cabinet));
  }
  return commands;
}

/**
 * Nachholen der Projekteigenschaften nach dem Entsperren (M10, Review N4): das Ergebnis abwarten und einen
 * Fehler melden, statt den Anwender im Glauben zu lassen, alles sei übernommen.
 */
export function retrySubmit(
  submit: () => Promise<EcadError | null>,
  onError: (error: EcadError) => void,
): void {
  void submit().then(
    (failure) => {
      if (failure !== null) onError(failure);
    },
    () => {
      onError(ecadError('INTERNAL'));
    },
  );
}
