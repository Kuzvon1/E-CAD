# ADR 0081 – Kontakte automatisch nummerieren

Status: angenommen (M13-Planung, 2026-12-29; Zähltabelle vom Anwender bestätigt)

## Kontext
Jede Instanz entsteht mit `connectionNames: {}`, jeder Schließer heißt deshalb 13/14. Das Dateiformat bleibt bei Stand 11; ob ein Name von Hand oder vom Programm stammt, lässt sich dort nicht speichern.

## Entscheidung
**Zählen** (`NumberContacts`, `rules/contactNumbering.ts`), je Kontaktpol aus `resolveContactPoles`:
- Auslöser ist die am Gerät belegte Ordnungsziffer, gemeinsam für alle Hilfskontakte. Frei → der Name bleibt. Belegt → nächste freie aufwärts bis 8, danach von 1 an. Die Funktionsziffern bleiben immer.
- Zeitkontakte und andere Sonderfunktionen zählen genauso: 57/58 belegt → 67/68; 15/16/18 → 25/26/28. In der Bibliothek trägt der abfallverzögerte Schließer 67/68. Die Ordnungsziffer sagt also nichts über die Verzögerungsart; die zeigt das Schaltzeichen.
- Einpolige Hauptkontakte: 1/2 → 3/4 → 5/6 → 7/8. Mehrpolige Hauptkontakte werden nie gezählt: Ihre Namen gehören zu L1, L2, L3, und ab 11/12 wären sie von Hilfskontakten nicht zu unterscheiden.
- Wechsler zählen als ein Pol. Trägt ein Symbol mehrere Pole (Doppeltaster 21/22 und 13/14), zählt jeder für sich.
- Ordnungsziffer 9 wird weder vergeben noch hochgezählt, weil die Bibliothek Überlastkontakte mit 95 bis 98 bezeichnet.
- „Nicht eindeutig“ heißt: Name außerhalb des Musters, Ziffer 9, mehrpoliger Hauptkontakt oder nichts mehr frei. Dann bleibt der Name, und `device.duplicateConnectionName` meldet eine Doppelung.

Das sind eigene Festlegungen nach verbreiteter Praxis, keine Normaussagen. `standards-expert` prüft sie.

**Wann gezählt wird**

| Vorgang | Verhalten |
|---|---|
| Platzieren an vorhandenem Gerät | zählen |
| Einem anderen Gerät zuordnen | zählen; ist die mitgebrachte Ziffer dort frei, bleibt der Name |
| Einfügen, Duplizieren, Makro an ein vorhandenes Gerät | wie Zuordnen |
| Einfügen als neues Gerät | Namen wie in der Vorlage, auch Doppelungen |
| Seite duplizieren (Kopien hängen am selben Gerät) | zählen |
| Kontakt bleibt an seinem Gerät | nie |

Mehrere Kontakte in einem Schritt: nach Seite, x, y, ID.

**Von Hand gesetzt** gilt ein Name, der nicht zum Muster des Symbols passt (`14a`, 17/18 an einem Schließer mit 13/14). Er bleibt immer. Ein Name im Muster (43/44) bleibt, solange seine Ziffer am Zielgerät frei ist; sonst zählt er weiter, auch wenn er von Hand kam. Alternative wäre, jeden gespeicherten Namen zu behalten. Dann ergäbe Kopieren eines gezählten Kontakts am selben Gerät immer eine Doppelung.

## Folgen
- Gespeichert werden nur Abweichungen von der Vorgabe des Symbols. Bestehende Projekte ändern sich nicht.
- M14 tauscht die Funktion für Geräte mit Artikelfunktionen aus, Signatur und Aufrufstellen bleiben.
- Zweite Darstellung desselben Kontakts auf einer elektrischen Seite bekommt eine neue Ziffer. Wer dieselbe will, trägt sie rechts ein.

## Nachtrag (M14-Planung, 2026-12-30)
Hat das Gerät Artikel mit Funktionen, vergibt `NameFromStock` die Namen (ADR 0087). Die Aufrufstellen bleiben, die Signatur nicht: Eine Liste von Namen reicht bei doppelten Bezeichnungen und halben Wechslern nicht aus. Ist nichts frei, gilt wieder die Zählung von hier.
