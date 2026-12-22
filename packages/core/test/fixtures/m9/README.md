# Golden-Datei „Beschriftungsmodell Beispielschrank“ (M9, von Hand)

`beispielschrank.labels.expected.json` ist die Erwartung für `buildLabelExchange(…, 'de')` auf dem
Beispielschrank (`buildGoldenCabinetDocument()`), je Zeile `[Art, Kennzeichen, Information, Text]`.
Die Zeilen sind aus den Eingabedaten des Beispielprojekts (Kennzeichen, Texte, Leisten, Seiten, Struktur;
`docs/plans/M5.md`, `M7.md`, `M8.md`) nach den Regeln unten hergeleitet, nicht aus der Ausgabe von
`buildLabelExchange`. Die IDs stehen nicht in der Datei: Der Test prüft, dass jede ID auf die Entität mit
diesem Text zeigt.

| Block | Zeilen | Reihenfolge | Information |
|---|---|---|---|
| Betriebsmittel | 25 | Navigator: alle unter `=A1`, darin die Orte `+B1`, `+M1`, `+S1`, darin natürlich nach BMK | Beschreibung des Orts |
| Klemmen und Pins | 4 + 5 + 5 + 6 = 20 | Leisten natürlich nach Kennzeichen (`+M1-X10` vor `+S1-X1`), darin Reihenfolge der Leiste | Funktionstext der Leiste |
| Gruppenschilder | 0 | der Beispielschrank hat keine (eigener Testfall in `test/exchange/labels.test.ts`) | `vor <Klemme>` bzw. `am Ende` |
| Seiten | 4 | Blattreihenfolge (`/1` … `/4`) | Seitenart |
| Struktur | 4 | erst Funktionen, dann Orte, je nach Code | Aspekt |

Zusammen 53 Einträge. Endwinkel, Endplatten und die Trennplatte sind Zubehör ohne bearbeitbaren Text.
