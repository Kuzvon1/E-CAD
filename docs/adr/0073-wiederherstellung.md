# ADR 0073 – Wiederherstellung nach einem Absturz

Status: angenommen (M12-Planung, 2026-12-28)

## Kontext
Jede bestätigte Änderung steht in der Arbeitskopie (ADR 0003, 0013). Nach einem Absturz bleibt sie 14 Tage liegen, wird aber nur protokolliert. Es fehlt, zu welcher Datei sie gehört, ob sie Änderungen enthält und ob eine Sicherungskopie einer Migration noch aussteht.

## Entscheidung
- Neben jeder Arbeitskopie liegt `<sessionId>.session.json` (`WorkCopyDescriptor`).
- Beim Start bietet Main Kopien mit ungespeicherten Änderungen an: **Wiederherstellen**, **Später**, **Verwerfen**. „Später“ ist die Vorgabe und auch die Folge von Esc. Verwerfen fragt nach.
- Ein wiederhergestelltes Projekt gilt als geändert. Es überschreibt nie von selbst: Speichern geht an den alten Pfad, mit der gewohnten Rückfrage, wenn die Datei inzwischen anders ist. Eine ausstehende Migrationssicherung wird vor dem ersten Überschreiben nachgeholt.
- Die Kopie wird geprüft wie eine fremde Datei. Ist sie beschädigt, bleibt sie liegen, und das Programm nennt den Ordner.
- Kopien ohne Begleitdatei erscheinen ohne Dateipfad; Speichern fragt nach dem Ort.
- Stürzt nur das Fenster ab, bietet Main an, es neu zu laden. Die Arbeitskopie ist noch offen.
- Kein zusätzliches automatisches Speichern: Die Arbeitskopie leistet das bereits.

## Folgen
- Verloren geht höchstens die letzte noch nicht bestätigte Änderung. Rückgängig-Schritte sind nach der Wiederherstellung weg.
- Verhalten bei Stromausfall ist nicht geprüft; `packages/db` setzt `synchronous` nicht, es gilt die Vorgabe von SQLite.

## Nachtrag (M12 T4): Aufräumen nach dem Angebot
- Die 14-Tage-Frist aus ADR 0003 lief beim Start vor dem Angebot; nach dem Urlaub war ein nie gesehener Stand weg. Aufgeräumt wird jetzt erst nach dem Angebot.
- Wiederherstellbare Kopien (ungespeicherte Änderungen oder unlesbare Begleitdatei) bleiben, bis „Verwerfen“ gewählt wird oder seit dem ersten „Später“ 14 Tage vergangen sind. Danach werden sie nicht mehr angeboten und entfernt; der Dialog nennt das Datum vorher. Ein späteres „Später“ verlängert nicht, sonst verfiele nie etwas.
- Der Vermerk liegt in `<sessionId>.offered.json`, nicht in der Begleitdatei: Er muss auch gelten, wenn diese unlesbar ist, ohne sie zu überschreiben.
- Saubere Kopien und Reste ohne Arbeitskopie behalten die bisherige Frist. Ist die Liste der wiederherstellbaren Kopien nicht lesbar, wird keine Kopie gelöscht.
- Der Ordner wächst nicht unbegrenzt: Jede wiederherstellbare Kopie wird beim Start angeboten und bekommt mit der ersten Antwort ihre Frist. Ohne Antwort bleibt sie.

