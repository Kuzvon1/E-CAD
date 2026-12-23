import type { Migration } from '@ecad/core';

/**
 * Migration 11 `page_disciplines` (ADR 0070). NIE ändern: sie ist durch die Golden-Fixtures `schema-v10.ecad`
 * (Migration) und `schema-v11.ecad` (Endzustand) abgesichert.
 *
 * Ändert keine Tabelle und keine Zeile: M11 speichert nur neue Werte in vorhandenen Feldern (Seiten-, Funktions-
 * und Darstellungsarten). Der höhere Stand sorgt dafür, dass ältere Programme die Datei als „mit neuerer Version
 * erstellt“ melden.
 */
export const pageDisciplines: Migration = {
  version: 11,
  name: 'page_disciplines',
  up() {
    // Absichtlich leer.
  },
};
