---
menu: insert.terminal, insert.cableDefinition, edit.assignCableCores, tools.manageTerminalStrips, tools.manageTerminalTypes, tools.manageCables, tools.manageCableTypes
features:
  - Klemmenleisten, Brücken, Zubehör
  - Steckverbinder mit Pins
  - Kabelverwaltung (Adern, Schirm)
  - Klemmenplan, Kabelplan, Verbindungsliste
  - Klemmentyp mit Funktion je Ebene
---
# Klemmen, Stecker, Kabel

## Klemmentypen und Leisten

1. `Extras › Klemmentypen …`: mit `Aus Vorlage anlegen` oder selbst. Funktionen sind Durchgangs-, Trenn-, Schutzleiter-, N-Trenn- und Sicherungsklemme, auch mit mehreren Ebenen.
2. `Einfügen › Klemme/Stecker …`: Leiste wählen oder neue anlegen, Typ wählen, `Platzieren`, dann auf das Blatt klicken.
3. `Extras › Klemmenleisten und Stecker …`: Reihenfolge ändern, Klemmen und Pins einfügen, umnummerieren, sortieren, Zubehör (Abschlussplatte, Endwinkel, Trennplatte, Distanzstück, Gruppenschild) und Brücken anlegen. Eine neue Leiste hat Endwinkel. Klemmen wählen Sie mit Klick auf die Zeile (am besten auf die Positionsnummer), mehrere mit `Umschalt` oder `Strg`. Eine Brücke braucht mindestens zwei Klemmen auf derselben Ebene.

![Das Fenster Klemmenleisten und Stecker, hier mit den Pins eines Steckverbinders](../bilder/klemmen-leiste.png)

Mehrstockklemmen werden je Ebene mit Punkt geschrieben, zum Beispiel `-X3:5.1`.

### Etagenklemme mit Schutzleiter

Hat ein Klemmentyp mehrere Ebenen, wählen Sie unter `Funktion` den Eintrag `je Ebene verschieden` und stellen darunter jede Ebene einzeln ein, zum Beispiel Ebene 1 als Schutzleiterklemme und Ebene 2 als Durchgangsklemme. `Projekt prüfen` meldet dann, wenn der Schutzleiter an der falschen Ebene liegt oder ein Außenleiter an der Schutzleiterebene, und nennt die Ebene (etwa `-X1:5.2`). Ohne diese Angabe prüft das Programm bei Mehrstockklemmen nicht, ob Schutzleiter und Klemme zusammenpassen.

## Kabel

1. `Extras › Kabeltypen …` legt den Aufbau (Adern, Farben, Schirm) fest.
2. `Extras › Kabel …` legt Kabel an und zeigt Adern und Ziele. Tragen Sie dort die `Länge (m)` ein. Damit sie in der Stückliste zählt, ordnen Sie dem Kabel einen Artikel in Metern zu und wählen als `Mengenart` `Je Kabellänge (Meter)`.
3. `Einfügen › Kabeldefinitionslinie …`: Kabel wählen, Start- und Endpunkt quer über die Leitungen klicken. Die gekreuzten Leitungen erhalten freie Adern.
4. Einzeln: Leitungen wählen, `Bearbeiten › Adern zuordnen …`.

Die Zuordnung geschieht nach Reihenfolge oder nach Farbe. Links im Reiter `Klemmen/Kabel` finden Sie alle Leisten und Kabel.

## Pläne

Klemmenplan, Kabelplan und Verbindungsliste sind Berichte, siehe [Berichte](09-berichte.md).

**Projekte aus Fassung 0.15.0 und älter:** Dort hat das Kabelfenster die eingegebene Länge hundertfach zu groß gespeichert, Stückliste und Kabelplan zeigten also zu viele Meter. Öffnen Sie in solchen Projekten `Extras › Kabel …` und tragen Sie die Längen neu ein. Das Programm ändert sie nicht von selbst.

Typische Fehler: Eine Leitung kreuzt das Kabel, bekommt aber keine Ader. Dann hat der Kabeltyp zu wenige freie Adern.
