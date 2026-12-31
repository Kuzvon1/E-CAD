# Review M15 – Ausgabe, Vorlagen, Bibliotheken

Grundlage: Vorgabe M15, `docs/plans/M15.md`, ADR 0092–0099. Zwei Gänge am 2026-12-31. Versuche mit Wegwerftests und unsichtbaren Fenstern, nicht Teil der Commits. Es ging kein Auftrag an einen Drucker.

# Erster Gang
Umfang: alle Änderungen seit 0.14.0. **Nicht freigegeben**, keine blockierenden Befunde, kein Datenverlust.

| Nr. | Befund | Erledigt |
|---|---|---|
| W1 | Beim Ersetzen eines Makros ging die alte Datei in den Papierkorb, bevor die neue geschrieben war. Scheiterte das Schreiben, fehlte das Makro | neue Datei daneben, Kopie der alten in den Papierkorb, dann umbenennen |
| W2 | „Abbrechen“ wirkte nicht mehr, sobald gesendet wurde | bricht sofort ab, beendet das Druckfenster, nennt die Zahl der schon übergebenen Blätter |
| W3 | Ein präpariertes JPEG hielt den Worker minutenlang fest | lineare Laufzeit, Test mit 8 MB |
| W4 | Fehlende Bilder verschwanden im Druck ohne Hinweis | Rahmen mit Kreuz |
| W5 | Ein beschädigtes Bild verhinderte das ganze PDF | Rahmen mit Kreuz, Fertigmeldung nennt die Zahl |
| G1–G6 | Texte ohne Abhilfe, falsche Meldung bei Ausgabe in eine Datei, fehlende Ortsangabe beim JSON-Export, Entwurf mit fehlenden Bildern, falsche Maße in einer Bildzeile | alle behoben |

# Zweiter Gang
Umfang: Korrekturen, „Allen Seiten zuweisen …“, Bildspeicher am Bildschirm, Handbuch. **Freigegeben, sofern** drei Punkte behoben und die Prüfungen grün sind:

| Nr. | Befund | Erledigt |
|---|---|---|
| V1 | Ein Test erwartete das alte Verhalten bei Seiten ohne Rahmen | angepasst |
| V2, V3 | Zwei falsche Sätze im Handbuch (Kapitel 21 und 02) | berichtigt |
| K1 | Drei Ansichten mit vielen großen Bildern luden sich gegenseitig endlos nach | behoben, Regressionstest |
| K2 | Abbruch beim ersten Einrichten der Drucksitzung störte einmal den nächsten Auftrag | behoben |
| K3 | Berichts-PDF nennt die Zahl unlesbarer Bilder nicht | offen |
| K4 | Passprüfung beim Zuweisen prüft auch Blätter, die nicht betroffen sind | offen, nur strenger als nötig |
| K5 | Handbuch 03: Kreuz heißt auch „nicht lesbar“ | ergänzt |

# Nicht geprüft
Echter Drucker und Treiber, Klick im PDF-Programm, Lineal auf Papier. Das prüft der Anwender.
