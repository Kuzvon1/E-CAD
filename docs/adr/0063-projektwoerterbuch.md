# ADR 0063 – Mehrsprachige Texte über ein Projektwörterbuch

Status: angenommen (M10-Planung, 2026-12-23; Speicherform vom Anwender bestätigt, 2026-12-23)

## Kontext
Projekttexte sollen in weiteren Sprachen ausgegeben werden. Dieselben Texte („Motorschutz“, „Reserve“) kommen in einem Projekt hundertfach vor.

| Option | Bewertung |
|---|---|
| Übersetzungen am Objekt | Eindeutig, aber jeder Text wird so oft übersetzt, wie er vorkommt; jede Entität, jeder Befehl und jeder Bericht ändert sich |
| **Wörterbuch je Projekt** | Jeder Text einmal, Modell unverändert, leicht auszutauschen; gleiche Wörter mit verschiedener Bedeutung brauchen einen Zusatz |

## Entscheidung
- **Wörterbuch:** Entität `translation` mit Bereich, Quelltext und Texten je Sprache. Bereich `all` gilt überall, ein Eintrag für eine Textart geht vor („Ein“ am Taster anders als im Artikeltext).
- **Eine Quellsprache je Projekt.** Bearbeitet wird immer in ihr.
- **Sprachsicht:** `localizeDocument` liefert ein Dokument mit ersetzten Texten. Zeichnung, Schriftfeld, Berichte und Exporte arbeiten damit unverändert. Befehle sehen es nie. Im Editor ist die Fremdsprache eine Ansicht nur zum Lesen, mit Hinweis und Rückschaltung; so kann keine Übersetzung als Quelltext gespeichert werden.
- **Ausgabe:** Sprache bei Projekt-PDF, Berichten, DXF und Bildern wählbar, Vorgabe Quellsprache. Feste Texte wie Spaltenköpfe gibt es in Deutsch und Englisch; andere Sprachen bekommen Englisch.
- **Fehlt eine Übersetzung,** steht der Quelltext da, nie eine Lücke. Der Export nennt vorher die Anzahl, die Regel `page.translationMissing` die Stellen.
- **Ändert sich ein Quelltext,** gilt er als unübersetzt; der alte Eintrag bleibt als „unbenutzt“. Der Manager bietet an, die alte Übersetzung zu übernehmen. Eine veraltete Übersetzung erscheint nie unbemerkt.
- **Nie übersetzt:** Kennzeichen, Klemmen- und Aderbezeichnungen, Leitungsnummern, Adressen, SPS-Symbolnamen, Potenzialnamen.
- **Austausch** als XLSX und CSV mit vorhandenen Lesern und Schreibern. Schlüssel ist (Bereich, Quelltext), deshalb passt eine Datei auch ins nächste Projekt. Import mit Vorschau, Konflikte einzeln, ein Undo-Schritt, leere Zellen ändern nichts.
- **Keine Übersetzung über das Netz.**

## Folgen
- Übersetzungen können länger sein als das Original; im Schriftfeld werden sie gestaucht (M9), auf der Zeichnung können sie überstehen. Eine Kontrolle am Bildschirm bleibt nötig.
- Zweisprachige Ausgabe auf einem Blatt ist nicht enthalten.
- Schriften mit Zeichen, die Noto Sans Regular nicht enthält (etwa Chinesisch), erscheinen im PDF als Ersatzzeichen; der Export warnt davor.
