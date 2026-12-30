import type { Migration } from '@ecad/core';

/**
 * Migration 12 `article_functions` (ADR 0090). NIE ändern: sie ist durch die Golden-Fixtures `schema-v11.ecad`
 * (Migration) und `schema-v12.ecad` (Endzustand) abgesichert.
 *
 * Keine Tabelle, keine Änderung an Artikeln: Artikel ohne `functions` bleiben „nicht erfasst“. Ergänzt nur die
 * Projekteinstellung `crossReferences.contactMirrorFreeContacts` als eingefrorenes Literal. Fehlt die Gruppe
 * (beschädigte Datei), bleibt sie fehlend; das Laden trägt dann alle Vorgaben ein (ADR 0026).
 */
export const articleFunctions: Migration = {
  version: 12,
  name: 'article_functions',
  up(ctx) {
    ctx.exec(
      "UPDATE project_settings SET data = json_set(data, '$.crossReferences.contactMirrorFreeContacts', json('false')) WHERE id = 1",
    );
  },
};
