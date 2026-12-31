# ADR 0100 – Führung beim ersten Start und Tutorial im Handbuch

Status: angenommen (2026-12-31)

## Kontext
Der Anwender wünscht beim ersten Start eine Führung durch das Programm und ein ausführliches Tutorial. Die Menüleiste ist nativ und lässt sich aus dem Fenster heraus nicht hervorheben. Ohne offenes Projekt sind Seitenbaum, Blatt und Eigenschaften leer.

## Entscheidung
- **Führung als modale Karte mit Ausschnitt** (`renderer/tour`): Sie zeigt, bedient aber nichts. Geübt wird im Tutorial. Schritte zur Menüleiste stehen oben links ohne Ausschnitt.
- **Gesehen ist eine App-Einstellung** (`tourSeen` in `settings.json`), nie Teil des Projekts. Fehlt der Wert, erscheint die Führung, also auch einmal nach der Aktualisierung von einer älteren Fassung. Gesetzt wird er beim Beenden oder Überspringen.
- **Ohne Projekt legt der erste Schritt ein leeres an**, ungespeichert und unverändert, damit beim Schließen niemand gefragt wird. Ein offenes Projekt bleibt unberührt.
- **Tutorial als Kapitel `tutorial-*.md` im Handbuch** statt als eigenes Fenster: Suche, Druck und Bilder gibt es dort schon. Das Inhaltsverzeichnis führt es getrennt über den Kapiteln zum Nachschlagen; `F1` ohne Thema öffnet weiter den Einstieg.
- **Ein E2E spielt das ganze Tutorial durch** (`tutorial.e2e.ts`) und liest Stellen, Artikel und Werte aus dem Text. Dabei entstehen auf Wunsch die Bilder.

## Folgen
- E2E starten mit `tourSeen: true` (`prepareSettings` in `helpers.ts`), sonst läge die Karte über jedem Fenster. Nur `tour.e2e.ts` startet wie beim ersten Mal.
- Ändern sich Bedienung oder Beschriftungen, die das Tutorial nennt, wird der Test rot und der Text ist nachzuziehen.
- Das Tutorial gibt es nur auf Deutsch, die Führung auch auf Englisch.
