# ADR 0016 – Betriebsmittelkennzeichnung (IEC 81346) und Auto-BMK

Status: angenommen (M2, 2026-12-19)

## Kontext
M2: „Betriebsmittelkennzeichnung (IEC 81346) und Auto-BMK“ (P0), Abnahme „BMK vergeben“. Kennzeichen bestehen aus Funktion (=), Ort (+) und Produkt (-); in M1 sind Funktion und Ort als Strukturknoten modelliert, Formatierung/Parsen in `packages/core/src/rules/designation.ts` (standards-expert). Für den Produktaspekt sind Kennbuchstaben nach Geräteklasse üblich; die Norm kennt eine ältere Einbuchstaben-Praxis (z. B. K, Q, F) und eine neuere Zweibuchstaben-Klassifizierung (z. B. KF, QA, FC). Beide sind in der Praxis verbreitet. Normtexte und -tabellen werden nicht kopiert.

## Entscheidung
- **Speicherung**: Device speichert Strukturknoten-IDs für = und + und den Produktcode (`K1`) als Text. Mehrstufige Produktkennzeichen (`-A1-K2`) sind in M2 nicht vorgesehen (später additiv). Technische Grenze `^([A-Z][A-Z0-9]{0,15})?$`; rules/ prüft fachlich (Buchstaben gefolgt von Zahl empfohlen; Abweichung = Hinweis, kein Fehler).
- **Anzeige am Symbol** (`DesignationSettings.displayMode`): Standard `differing` – nur die Teile, die von der Struktur der Seite abweichen (auf Seite `=A1+S1/3` zeigt ein Device `=A1+S1-K1` nur `-K1`); alternativ `full` oder `productOnly`. Navigator, Eigenschaftenfenster und Berichte zeigen immer vollständig. Schreibweise (`repeatPrefix`/`dotSeparated`) aus den M1-Einstellungen.
- **Eingabe**: `parseDeviceDesignation` liest `=A1+S1-K1`, `-K1` oder `K1`; fehlende Aspekte kommen aus dem Kontext (bisherige Zuordnung bzw. Seite). Strukturcodes müssen existieren (die UI bietet „Strukturknoten anlegen?“ an, als eigener Command in derselben Transaktion).
- **Kennbuchstabe**: aus der Funktionsdefinition (`FunctionDefinition.letterCodes`), Projekteinstellung `letterCodeScheme` (`singleLetter` Standard, `twoLetter` wählbar). Die Zuordnungstabelle pflegt der standards-expert in eigenen Worten als Vorschlag; der Anwender kann jeden Code frei überschreiben.
- **Auto-BMK** (`ProposeProductCode`, rein, in rules/): Zähler je Kennbuchstabe; Zählbereich `structure` (je =/+ des Device, Standard) oder `project`; Nummerierung `fillGaps` (kleinste freie Nummer ≥ 1, Standard) oder `increment` (höchste + 1). Mehrere Vergaben in einer Operation (Einfügen, Neu kennzeichnen) reservieren fortlaufend (`reserved`), sortiert nach Seitenreihenfolge und Lage auf der Seite (oben→unten, links→rechts), damit Ergebnisse deterministisch sind.
- **Wann**: beim Platzieren eines Symbols mit neuem Device (`autoAssignOnPlace`, Standard an), beim Einfügen/Duplizieren mit Modus `renumber` (Vorgabe `renumberOnPaste`), per Befehl „Neu kennzeichnen“ für ausgewählte Devices. Weitere Darstellungen (Kontakte) eines vorhandenen Device bekommen kein neues Kennzeichen, sondern werden zugeordnet.
- **Eindeutigkeit** wird im Modell erzwungen (ADR 0015): Gibt der Anwender ein vorhandenes Kennzeichen ein, fragt die UI „Dem vorhandenen Betriebsmittel zuordnen?“ und führt dann `assignDevice` aus, statt ein Duplikat anzulegen.
- **Erweiterungen später**: kennzeichnende Nummerierung nach Seite/Pfad (z. B. `-K305` = Seite 3, Pfad 5) braucht das Pfadraster aus M4 und kommt dort als weiterer Wert von `numbering` hinzu (additiv, Einstellung mit Standard).

## Folgen
- Kennzeichen ändern sich nie „von selbst“ (keine Live-Umnummerierung beim Verschieben); nur ausdrückliche Befehle vergeben neu. Das hält Undo und Querverweise (M4) stabil.
- Doppel-BMK kann im Modell nicht entstehen; die Regelprüfung „Doppel-BMK“ in M3 bezieht sich dann auf gleiche Produktcodes über Strukturen hinweg bzw. ungekennzeichnete Devices (Hinweis).
- Einstellungen liegen in `ProjectSettings.designation` (Migration 3 ergänzt Standardwerte).
