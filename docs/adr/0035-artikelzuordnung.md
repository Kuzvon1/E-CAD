# ADR 0035 – Artikelzuordnung, Zubehör, Varianten und Summenregeln

Status: angenommen (M6-Planung, 2026-12-21; Vererbung und Variantenbegriff vom Anwender zu bestätigen)

## Kontext
ROADMAP M6: Zuordnung Artikel ↔ Betriebsmittel (mehrere Artikel je Gerät mit Menge), Zubehör/Mehrfachartikel, Varianten. Damit die Stückliste vollständig ist, müssen auch Klemmen, Pins, Zubehörteile der Leisten (Endplatte, Endwinkel …), Brücken und Kabel Artikel tragen (Modell M5, ADR 0028/0029). Klemmen und Kabel entstehen meist aus Typen (Klemmentyp, Kabeltyp).

## Entscheidung
- Eigene Entität **`articleAssignment`**: Projektartikel + Besitzer + Menge (1/1000) + Mengenart + Zweck + Variante + Reihenfolge. Besitzer: `device`, `stripEntry`, `terminalBridge`, `terminalType`, `cableType` (Contract `articles.ts`). Mehrere Zuordnungen je Besitzer = Mehrfachartikel (z. B. Leuchtmelder = Kopf + LED-Element + Halter).
- **Vererbung** (`resolveArticleUsages`, rein in core):
  1. Klemme ohne eigene Zuordnung erbt die `part`-Zuordnungen ihres Klemmentyps (einmal je Klemme, unabhängig von der Ebenenzahl).
  2. Endplatte ohne eigene Zuordnung erbt die `endPlate`-Zuordnungen des Typs der nächsten vorangehenden Klemme in der Leiste (damit wird das M5-Zubehör „braucht Endplatte“ artikelfähig).
  3. Kabel-Device ohne eigene Zuordnung erbt die Zuordnungen seines Kabeltyps. Mengenart `perCableLength`: Menge = Faktor × Kabellänge in m; fehlt die Länge, Menge 0 und Warnung.
  4. Pins, übrige Zubehörteile (Endwinkel, Trennplatte …), Brücken und normale Betriebsmittel: nur eigene Zuordnungen.
  Eigene Zuordnungen ersetzen die geerbten vollständig (kein Mischen), damit „dieser eine Klemmenblock ist ein anderer“ einfach geht.
- **Zubehör am Artikel**: Liste (Schlüssel + Menge je Einheit) im Artikel selbst; die Stückliste zählt es automatisch mit (eine Ebene, Zubehör von Zubehör wird nicht aufgelöst; fehlt der Zubehörartikel im Projekt → Warnzeile).
- **Varianten**: Zuordnungen tragen einen Variantennamen ('' = Grundausführung). Projekteinstellung `articles.activeVariant`: Hat ein Besitzer Zuordnungen mit genau diesem Namen, gelten nur diese, sonst die Grundausführung. Beispiel: Variante `USA` ersetzt bei `-M1` den Motor. Die Stückliste kann je Bericht eine andere Variante zeigen (`BomOptions.variant`).
- **Summenregeln Stückliste**: eine Zeile je Artikel und Gruppe; Menge = Summe aller Verwendungen (inkl. Zubehör, abschaltbar); Gesamtpreis = Menge × Einzelpreis (BigInt, kaufmännisch auf 1/10 000); Summe je Gruppe und gesamt **je Währung**; Zeilen ohne Preis zählen nicht und werden gezählt; gemischte Währungen → Warnzeile. Spalte „Betriebsmittel“: Kennzeichen aller verwendenden Devices (Einträge/Brücken/geerbte Klemmen → Leisten-Device, Kabel → Kabel-Device).
- Lösch-Kaskaden: Besitzer gelöscht → seine Zuordnungen im selben ChangeSet gelöscht; Artikel nur löschbar, wenn unbenutzt. Zwischenablage nimmt Zuordnungen und die benötigten Artikel mit (gleicher Schlüssel im Zielprojekt → vorhandene Kopie wird genutzt).

## Folgen
- Stückliste, Betriebsmittelliste und Eigenschaftenfenster lesen dieselbe Auflösung; nichts davon wird gespeichert.
- Ein späteres „Artikel-Makro“ (M11) kann Zuordnungen kopieren (`copyAssignments`).
- Regelprüfung meldet fehlende Artikel, fehlendes Zubehör, fehlende Kabellängen als Hinweise (nicht als Fehler).

## Nachtrag (M6-Umsetzung, 2026-12-21)
- Zwischenablage: `ClipboardPayload` trägt additiv `articles?` und `articleAssignments?`. Beim Einfügen bekommen nur neu angelegte Besitzer Zuordnungen; Artikel mit gleichem Schlüssel im Ziel werden wiederverwendet (Zielkopie bleibt), Abweichungen meldet ein Hinweis (`findClipboardArticleConflicts`).
- Variantenregel gilt je Besitzer und je Zweck (`part`, `endPlate`); Endplatten erben vom Typ der vorangehenden Klemme. Ist die Hauptmenge 0 (Kabel ohne Länge), entstehen keine Zubehörverwendungen.
- Besitzer ohne eigenes Eigenschaften-Ziel (Brücke, Klemmentyp, Kabeltyp, Zubehörteil) erhalten die Gruppe „Artikel“ über `buildArticlePropertyGroup`.
- Regelprüfung: `RuleTarget` additiv um `{ type: 'article', articleId }`; Befunde zu Projektartikeln öffnen das Fenster „Projektartikel“.
