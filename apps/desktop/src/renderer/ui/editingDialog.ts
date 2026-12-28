/**
 * „Ist ein bearbeitendes Fenster offen?“ (Review M11 W6). Zentral für alle Dialoge: Solange eines offen ist,
 * ändern Plugins und Skripte nichts – sonst schriebe „OK“ den Stand vom Öffnen darüber. Ausgenommen sind nur
 * Fenster, die sich mit `data-plugin-passive` als harmlos ausweisen (Erweiterungen, Skripte, Plugin-Fenster);
 * ein neuer Dialog zählt damit von selbst.
 */
export const isEditingDialogOpen = (): boolean =>
  document.querySelector('[role="dialog"]:not([data-plugin-passive])') !== null;
