# M13 – Fachprüfung Kontaktnummerierung

Geprüft: Zähltabelle des Plans und die Sätze in ADR 0081. Grundlage ist allgemeines Fachwissen zur Anschlussbezeichnung von Schaltgeräten (Umfeld IEC 60947-1 / EN 50005), kein Normtext wurde herangezogen. Die Aussagen sind deshalb eine Einschätzung und kein Konformitätsnachweis.

## Ergebnis
Die Tabelle ist fachlich brauchbar und ohne Änderung umgesetzt.

| Punkt | Einschätzung |
|---|---|
| Ordnungsziffer + Funktionsziffer, 1/2 Öffner, 3/4 Schließer | verbreitete Praxis |
| 5/6 und 7/8 für Öffner und Schließer mit Sonderfunktion (verzögert, Überlast) | verbreitete Praxis, Funktionsziffern bleiben beim Zählen |
| Wechsler 11/12/14, verzögert 15/16/18, nächster 21/22/24 bzw. 25/26/28 | verbreitete Praxis |
| Gemeinsame Ordnungsziffer für alle Hilfskontakte eines Geräts | verbreitete Praxis |
| Ziffer 9 für Überlastkontakte (95/96, 97/98) freihalten | übliche Bezeichnung; dass 9 nie vergeben wird, ist eigene Festlegung |
| Zweiter anzugverzögerter Schließer 57/58 → 67/68 (Entscheidung des Anwenders: 57/58 bleibt Vorgabe) | zulässig, weil die Ordnungsziffer nur zählt. Hinweis: In der Bibliothek ist 67/68 die Vorgabe des abfallverzögerten Schließers; die Verzögerungsart zeigt allein das Schaltzeichen |
| Einpolige Hauptkontakte 1/2 → 3/4 → 5/6 → 7/8 | eigene Festlegung, plausibel. Bei N- oder Sonderpolen kann die reale Bezeichnung abweichen (unsicher) |
| Mehrpolige Hauptkontakte nicht zählen | sinnvoll, die Namen gehören zu den Außenleitern |

## Grenzen
- Reale Schütze und Hilfsschalterblöcke haben feste Bezeichnungen, die vom Zählen abweichen können (z. B. eingebauter Öffner). Ohne Artikelfunktionen (M14) lässt sich das nicht wissen; Namen sind von Hand änderbar.
- Eine zweite Darstellung desselben Kontakts auf einer elektrischen Seite (auch Übersichtsseite) bekommt eine neue Ziffer.
- „Nicht elektrisch“ heißt Übersichtsschaltplan einphasig (`singleLine`), Fluid- und Verfahrensplan. Die Seitenart `overview` gilt im Modell als elektrisch und zählt mit.

## Umsetzung
`packages/core/src/rules/contactNumbering.ts`; Tests in `packages/core/test/rules/contactNumbering.test.ts` und `packages/core/test/acceptance/m13/contacts.test.ts`.
