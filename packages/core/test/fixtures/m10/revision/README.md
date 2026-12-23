# Vergleich zweier Stände „Förderband mit SPS“ (M10, von Hand)

Geschrieben vom core-engine-Agent (Aufgabe T4) aus den zehn Änderungen des Plans, **vor** dem Vergleichscode.

| Datei | Inhalt | Prüfer |
|---|---|---|
| `stands.ts` | Stand A und Stand B, Revisionen A und B | T4, T7 |
| `comparison.expected.json` | Änderungen, Zähler, Seitenliste, Angaben der Revisionsliste | T4, T7 |

Stand A = `buildGoldenPlc()` plus Seite /4 „Freigaben“, Seite /5 „Reserve“ (ein Text), Hilfsschütz -K3 (Spule
Seite 2, Schließer Seite 4) und der Artikel BWN-HR-24 an -K2.

## Die zehn Änderungen und was sie fachlich bedeuten
| Nr. | Änderung | Bedeutung | Erwartung |
|---|---|---|---|
| 1 | Leitung 24V → -X3:1: 0,75 → 1,5 mm² | Verdrahtung in der Werkstatt ändern | Leitung, elektrisch; Seite 2 |
| 2 | -S3 heißt -S4 | Gleiches Gerät, neues Schild; kein Löschen mit Neuanlage | Gerät, Text; Seite 3 |
| 3 | Leuchte -P1 4 mm verschoben | Nur Zeichnung, nichts an der Anlage | Gerät, Lage; Seite 2 |
| 4 | Seite /6 „Wartung“ neu | Blatt in den Ordner einlegen | Seite hinzugefügt; ihr Text zählt zur Seite |
| 5 | Seite /5 „Reserve“ gelöscht | Blatt aus dem Ordner nehmen | Seite entfernt, steht zuletzt |
| 6 | -K2: Artikel BWN-HR-24 → BWN-HR-24N | Anderes Teil bestellen; Zeichnung unverändert | Gerät, Teile; Artikel neu. Die Seite zählt nicht wegen dieser Änderung |
| 7 | Klemme -X3:7 eingefügt, auf Seite 2 gezeichnet | Zusätzliche Klemme auf der Hutschiene | Klemmenleiste, elektrisch und Teile; Seite 2 |
| 8 | -A2 Kanal 1: E0.1 → E1.1 | SPS-Programm anpassen | SPS, elektrisch; Seite 3 |
| 9 | Titel Seite 1 | Schriftfeld | Seite, Text; Seite 1 |
| 10 | Spule -K3 von Seite 2 nach Seite 1 | Darstellung umgezogen; der Querverweis am Schließer zeigt woandershin | Gerät, Lage; Seiten 1 und 2 geändert, **Seite 4 abgeleitet** |

Regeln der Erwartung: Lagen in mm als `x/y`, Querschnitt in mm² mit Dezimalkomma (Projektsprache de),
Felder je Eintrag nach Name, Einträge nach Art und natürlich nach Kennzeichen, Seiten in Blattreihenfolge.
`change` nennt die Nummer aus der Tabelle. Revision A führt alle Seiten von Stand A als `initial`.
