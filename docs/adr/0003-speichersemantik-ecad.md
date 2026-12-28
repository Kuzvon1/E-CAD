# ADR 0003 – Speichersemantik der `.ecad`-Datei

Status: angenommen (M0, 2026-12-18)

## Kontext
Anwender (Elektrotechniker) erwarten Dokument-Semantik wie in jedem Desktop-Programm: Neu, Öffnen, Speichern, Speichern unter, Hinweis auf ungespeicherte Änderungen, „Nicht speichern“ verwirft wirklich. SQLite legt dagegen nahe, direkt auf der Datei zu arbeiten (jede Transaktion sofort persistent). Zusätzlich gilt aus CLAUDE.md: beim Öffnen älterer Projekte nie Daten verlieren; Migrationen mit Backup.

Optionen:
1. **Direkt auf der Datei**: einfach, aber „Speichern“/„Nicht speichern“ ist bedeutungslos; ein Absturz mitten in einer Folge von Änderungen hinterlässt einen halbfertigen Stand in der Originaldatei; Dateien auf Netzlaufwerken (SMB) sind für SQLite-Sperren unzuverlässig; Migration würde die Originaldatei sofort verändern.
2. **Arbeitskopie + atomares Zurückschreiben**: App arbeitet auf einer lokalen Kopie; Speichern erzeugt einen konsistenten Schnappschuss und ersetzt die Zieldatei atomar.

## Entscheidung
Option 2 – **Arbeitskopie mit atomarem Speichern**. Implementiert in `@ecad/db` hinter `ProjectStore`/`ProjectSession` (`packages/core/src/contracts/persistence.ts`).

Ablauf:
- **Neu**: leere Arbeitskopie `<workDir>/<sessionId>.sqlite` anlegen, alle Migrationen ausführen, `project`-Zeile schreiben. `filePath = null`, nicht dirty.
- **Öffnen**: Quelldatei read-only öffnen und prüfen (SQLite-Header, `application_id = 0x45434144`, `user_version` ≤ aktuelle Version, `quick_check`). Inhalt per SQLite (`VACUUM INTO` bzw. Backup-API, nicht per Dateikopie) in die Arbeitskopie übernehmen, Quelle schließen. Arbeitskopie bei Bedarf migrieren (ADR 0006). `mtime` und Größe der Quelle merken. Die Originaldatei wird beim Öffnen nie verändert.
- **Arbeiten**: Arbeitskopie im WAL-Modus, `foreign_keys = ON`. Jede inhaltliche Änderung setzt das Dirty-Flag der Sitzung. Eine Migration allein setzt es nicht.
- **Speichern** (an bekannten Pfad):
  1. Externe Änderung prüfen: `mtime`/Größe der Zieldatei ≠ gemerkte Werte → `FILE_CHANGED_EXTERNALLY` (UI fragt; erneuter Aufruf mit `overwriteExternalChanges`).
  2. Wurde beim Öffnen migriert und wird die Originaldatei zum ersten Mal überschrieben: Backup `<name>.v<alteVersion>-backup.ecad` neben der Datei anlegen (exklusiv; existiert es, mit Zeitstempel-Suffix). Schlägt das fehl → `SAVE_FAILED`, nichts wird überschrieben.
  3. `VACUUM INTO` in eine Temp-Datei **im Zielordner** (gleiches Laufwerk → Rename ist atomar), Datei per `fsync` sichern.
  4. Temp-Datei per `rename` über die Zieldatei. Unter Windows bei `EPERM`/`EBUSY` (Virenscanner, Indexer) bis zu 5 Wiederholungen mit kurzer Pause; danach Temp löschen, `SAVE_FAILED`.
  5. Dirty zurücksetzen, `mtime`/Größe neu merken.
- **Speichern unter**: wie Speichern, aber ohne Externe-Änderung-Prüfung der alten Datei und ohne Migrations-Backup (Original bleibt ohnehin unverändert); fehlende Endung `.ecad` wird ergänzt; danach ist der neue Pfad der Sitzungspfad. Die Projekt-ID bleibt gleich.
- **Schließen**: Arbeitskopie (inkl. `-wal`/`-shm`) löschen. Rückfragen bei Dirty macht die UI (Main-Prozess), nicht db.
- Die gespeicherte `.ecad` ist immer **eine einzelne Datei** im Journal-Modus DELETE (keine Begleitdateien), damit Anwender sie kopieren, mailen und versionieren können.

## Folgen
- „Nicht speichern“ verwirft zuverlässig; Abstürze beschädigen nie die Originaldatei.
- Speichern kostet Zeit proportional zur Dateigröße (`VACUUM INTO`). Für M0 vernachlässigbar; ab großen Projekten (M12, 500+ Seiten) messen. Autosave kann denselben Mechanismus in eine Sicherungsdatei nutzen.
- Arbeitskopien verwaister Sitzungen (Absturz) bleiben in `workDir` liegen. Sie sind die Grundlage für eine spätere Wiederherstellung; Wiederherstellen ist ein offener Punkt (spätestens M12).
- **Nachtrag M0-Review:** Beim Start werden verwaiste Arbeitskopien nicht pauschal gelöscht. Die App protokolliert sie (Anzahl, Alter) und entfernt nur Einträge, die älter als 14 Tage sind. So bleibt ein abgestürzter Stand zwei Wochen lang für die spätere Wiederherstellung erhalten, ohne dass `workDir` unbegrenzt wächst.
- **Nachtrag M0-Review:** Begleitdateien (`-wal`, `-shm`, `-journal`) neben einer `.ecad` werden beim Öffnen und Speichern definiert behandelt; das Öffnen legt nie Dateien neben der Quelle an (Details in packages/db).
- Keine Dateisperre in M0: zwei Instanzen können dieselbe Datei öffnen. Die Prüfung auf externe Änderung verhindert stilles Überschreiben. Echte Mehrbenutzer-Regeln kommen in M10.
- Das Dirty-Flag lebt in der Sitzung (db), damit alle Schreibwege es zwangsläufig setzen; die UI liest es nur.

Hinweis (M12): Wiederherstellung und Begleitdatei der Arbeitskopie: ADR 0073.

Nachtrag (M12 T4): Die 14-Tage-Frist gilt für wiederherstellbare Kopien erst ab dem ersten „Später“; Aufräumen nach dem Angebot (ADR 0073, Nachtrag).
