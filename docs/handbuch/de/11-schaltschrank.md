---
menu: tools.manageCabinets, tools.createCabinetLayoutPage, tools.exportCabinetPlanPdf
features:
  - Montageplatte, Hutschiene, Kanäle (2D)
  - Bauteilplatzierung mit Maßen, Kollisionsprüfung
  - Kanalfüllgrad, Beschriftungsliste
  - Verdrahtungsliste für Montage
---

# Schaltschrank

Der Aufbau ist zweidimensional. Ein 3D-Schrank gibt es nicht.

## Schrank anlegen

1. `Extras › Schaltschrankaufbau …`, dann `Neuer Schrank …`. Geben Sie Name, Ort und Maße an; Montageplatte und Tür entstehen dabei.
2. Die Betriebsmittel, die am Ort des Schranks (oder darunter) liegen, erscheinen als `Nicht platziert`. Setzen Sie bei Ihren Geräten also den passenden Ort.
3. `Schiene aufziehen` und `Kanal aufziehen`, dann mit gedrückter Maustaste ziehen.
4. Ein Betriebsmittel wählen, Schiene und Position angeben und `Platzieren`. Leerer Abstand bedeutet: erste freie Lücke.

Verschieben mit der Maus oder den Pfeiltasten (1 mm, mit `Umschalt` 10 mm), `R` dreht, `Entf` entfernt aus dem Schrank.

![Schrank mit Montageplatte, Schienen, Kanälen und Geräten](../bilder/schrank-aufbau.png)

## Maße, Abstand, Füllgrad

Maße kommen aus dem Artikel (Breite, Höhe, Tiefe). Fehlt er, gilt ein Ersatzmaß. Unter `Befunde` meldet das Programm Überschneidungen, unterschrittene Mindestabstände und überfüllte Kanäle.

Die Startwerte sind **Annahmen, keine Norm- oder Herstellerwerte**; siehe [Grenzen und Annahmen](21-grenzen-annahmen.md). Sie stehen in `Datei › Projekteigenschaften …` unter Schaltschrank. Wo ein angenommener Wert wirkt (Füllgrad, Mindestabstand, Ersatzmaß, Befunde), steht das Zeichen `Annahme`. Unter den Befunden führt `Im Handbuch: Grenzen und Annahmen` zum Kapitel.

## Material: Schienen und Kanäle

Im Schrankfenster steht rechts unter den Eigenschaften `Material: Schienen und Kanäle` mit Profil, Stück und Gesamtlänge. Wählen Sie je Profil in der Liste einen Artikel des Projekts (sonst „– kein Artikel –“) oder holen Sie ihn mit `Aus Artikelstamm …`: suchen, auswählen, `Zuweisen`. `Rückgängig` nimmt die Zuweisung zurück. Sie gilt für alle Teile mit denselben Maßen im Projekt. Artikel in Metern zählen die Länge, andere je Stück. Die Mengen sind **ohne Verschnitt**. Nur Profile mit Artikel stehen in der Stückliste.

## Aufbauplan und Listen

- `Extras › Aufbauplan-Seite anlegen …` setzt eine Seite der Art Schaltschrankaufbau mit Maßstab.
- `Extras › Aufbauplan als PDF exportieren …` gibt alle diese Seiten aus.
- Verdrahtungsliste, Beschriftungsliste und Kanalbelegung legen Sie unter `Berichte › Berichte im Projekt …` an.

Die Längen der Verdrahtungsliste sind **geschätzt** und die Reihenfolge von Potenzialketten ist ein Vorschlag. Schutzleiter werden nie als Kette vorgeschlagen. Kabel zählen beim Füllgrad nicht mit; Kanäle mit Feldkabeln sind also voller als angezeigt.
