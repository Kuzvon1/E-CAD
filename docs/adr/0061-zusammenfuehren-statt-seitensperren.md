# ADR 0061 – Zusammenarbeit: Kopien zusammenführen statt Seiten sperren

Status: **zurückgestellt** (2026-12-23). Der Anwender braucht das Arbeiten zu mehreren vorerst nicht („mehrere arbeiten brauchen wir nicht unbedingt“). Nichts davon ist in M10 umgesetzt, auch nicht Austauschstände und Hinweisdatei. Der Text bleibt als Grundlage; das Format lässt sich später additiv ergänzen.

## Kontext
Mehrere Personen sollen an einem Projekt arbeiten. Das Programm hat keinen Server und arbeitet ohne Netz.

| Option | Bewertung |
|---|---|
| Sperren je Seite | Eine Sperre in der eigenen Kopie sieht der Kollege nicht. Auf einem Netzlaufwerk bräuchte es gleichzeitigen Schreibzugriff auf eine SQLite-Datei, der dort nicht zuverlässig ist. Betriebsmittel, Klemmen und Potenziale liegen außerdem über mehrere Seiten, eine Seitensperre schützt sie nicht. |
| Text-Merge mit Git über den JSON-Ordner | Vereint Zeilen, nicht Schaltpläne; Verweise können brechen; setzt Git voraus |
| **Drei-Wege-Zusammenführung im Programm** | Jeder arbeitet frei an seiner Kopie, Konflikte erscheinen in Fachsprache |

## Entscheidung
- **Ablauf:** „Kopie für Kollegen erstellen“ legt einen Austauschstand ab (ADR 0060), speichert die Kopie und danach das eigene Projekt. Später „Stand eines Kollegen einarbeiten“ mit `.ecad` oder JSON-Ordner. Die gewählte Datei wird nur gelesen.
- **Ausgangsstand** ist der neueste Stand, der über seine Prüfsumme in beiden Dateien vorkommt (Austauschstand oder Freigabe). Nicht eindeutig oder nicht vorhanden: Der Anwender wählt ihn, auch als Datei. **Ohne Ausgangsstand keine Zusammenführung**, denn dann ist „neu bei mir“ nicht von „beim Kollegen gelöscht“ zu unterscheiden. Nach dem Einarbeiten wird der Stand des Kollegen als `merged` abgelegt; die nächste Runde beginnt dort.
- **Einheit** ist die Entität, bei wenigen Arten mit unabhängigen Feldern das Feld (`MergeFieldwiseKinds`). Eine Leitung wird nie halb übernommen.
- **Gleichsetzen:** Haben beide denselben Artikel, dasselbe Potenzial oder Symbol neu angelegt, erhält es eine ID. Bei Projektsymbolen zählen Bibliothek, Schlüssel und gleiche Zeichnung; verschiedene Zeichnungen sind ein Konflikt.
- **Konflikte** werden einzeln gewählt, ohne Vorauswahl: meins, seins, bei doppelten Seitennummern und Kennzeichen auch beides mit neuer Nummer. „Alle meine“ und „Alle seine“ gibt es je Gruppe und gesamt. Vor der letzten Wahl ist „Übernehmen“ gesperrt.
- **Gültigkeit:** Geänderte Entitäten, die über Verweise, eindeutige Werte oder Zählregeln zusammenhängen, bilden eine Gruppe. Kommt die ganze Gruppe von einer Seite, stehen alle Beteiligten so wie in einem in sich gültigen Projekt; diese Wahl geht also immer. Einzelwahlen, die nicht zusammenpassen, lehnt `resolveMerge` mit Nennung der Gruppe ab. Zusätzlich prüft `createDocumentState` jedes Ergebnis vor dem Anwenden.
- **Ergebnis** ist ein Undo-Schritt im offenen Projekt. Die Datei ändert sich erst beim Speichern.
- **Sichtbar machen, was gültig, aber falsch sein kann:** Seiten, auf denen beide gearbeitet haben, stehen in einer Liste zum Ansehen. Danach läuft die Regelprüfung; neue Befunde werden hervorgehoben.
- **Verschiedene Projekte:** Unterscheidet sich die Projekt-ID, fragt die App deutlich nach. Projektname und Beschreibung bleiben die eigenen, eine Abweichung wird genannt.
- **Netzlaufwerk:** Neben der geöffneten Datei liegt ein Hinweis (`OpenNoticeFile`). Wer sie ein zweites Mal öffnet, sieht Name und Zeit und kann abbrechen, eine Kopie öffnen oder trotzdem öffnen. Reiner Hinweis; gegen stilles Überschreiben schützt weiterhin die Prüfung auf externe Änderung (ADR 0003).

## Folgen
- Kein gleichzeitiges Arbeiten in Echtzeit. Wer viel an derselben Seite arbeitet, bekommt Konflikte; Absprache bleibt sinnvoll.
- Bei Nutzung von Git führt man zwei Ordner im Programm zusammen, nicht mit Git.
- Vergisst man, nach dem Erstellen der Kopie zu speichern, fehlt der Ausgangsstand im eigenen Projekt; deshalb gehört das Speichern zum Befehl.
- Stände liegen im Klartext in der Datei: Wer die Kopie bekommt, kann auch frühere Stände lesen. Der Dialog sagt das.
