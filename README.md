# ECAD Studio

Elektro-CAD für Schaltpläne und Schaltschränke. Läuft als Windows-Programm, arbeitet ohne Internet und speichert jedes Projekt in einer eigenen Datei auf Ihrem Rechner.

> **Testfassung.** Das Programm ist in Entwicklung und noch nicht im täglichen Einsatz erprobt. Bewahren Sie von wichtigen Projekten immer eine Kopie auf und prüfen Sie Pläne, bevor danach gebaut wird.

*English summary: ECAD Studio is an offline electrical CAD application for schematics and control cabinets (Windows, open source, Apache 2.0). The user interface is available in German and English; the full manual is in German, with a [short version in English](docs/handbuch/en).*

![Hauptfenster mit Seitenbaum, Schaltplan und Eigenschaften](docs/handbuch/bilder/reiter.png)

## Was das Programm kann

- **Schaltpläne zeichnen:** selbst gezeichnete Schaltzeichen nach IEC 60617, Leitungen mit Potenzialen, Kennzeichen nach IEC 81346. Kontakte nummeriert das Programm selbst.
- **Querverweise:** Spule, Kontakte und Unterbrechungsstellen finden sich gegenseitig, der Kontaktspiegel entsteht von allein.
- **Klemmen, Stecker und Kabel:** Leisten, Brücken und Adern verwalten.
- **Artikel:** eigener Artikelstamm mit Import aus CSV und Excel. Artikel kennen ihre Kontakte und Anschlüsse und lassen sich direkt auf das Blatt setzen.
- **Berichte:** Stückliste, Klemmenplan, Kabelplan, Verbindungsliste und Inhaltsverzeichnis, immer aus dem Plan berechnet.
- **SPS:** Baugruppen, Adressen, Belegungslisten und Austausch über AutomationML.
- **Schaltschrank:** maßstäblicher Aufbauplan mit Schienen, Kanälen und Füllgrad.
- **Prüfung und Revisionen:** Regelprüfung für häufige Fehler, abgelegte Stände und Vergleich.
- **Ausgabe:** maßstäblich drucken, PDF mit anklickbaren Querverweisen, DXF, SVG, PNG, Excel und CSV.
- **Eigene Gestaltung:** Schriftfeld mit Firmenlogo, eigene Symbole und Bibliotheken, Makros, Übersetzung der Plantexte.

![Schaltschrankaufbau mit Maßen und Füllgrad der Kanäle](docs/handbuch/bilder/schrank-aufbau.png)

Die vollständige Liste mit Stand steht in [docs/FEATURES.md](docs/FEATURES.md).

## Installieren

1. Unter [Releases](https://github.com/Kuzvon1/E-CAD/releases) die neueste Datei `ECAD.Studio.Setup.….exe` herunterladen (Windows, 64 Bit).
2. Doppelklicken. Administratorrechte sind nicht nötig.
3. Das Programm ist nicht signiert. Meldet Windows „Der Computer wurde durch Windows geschützt“, auf `Weitere Informationen` und dann `Trotzdem ausführen` klicken. Die Prüfsumme (SHA-256) steht bei jeder Fassung dabei.

Wenn Sie an mehreren Rechnern arbeiten, aktualisieren Sie alle zusammen: Ältere Fassungen öffnen neuere Projekte nicht. Ältere Projekte öffnet das Programm weiter und legt vor der Umwandlung eine Sicherungskopie an.

## Erste Schritte

Beim ersten Start zeigt eine kurze Führung das Programm. Danach hilft das Tutorial unter `Hilfe › Tutorial`. Das Handbuch öffnet sich im Programm mit `F1`. Zum Lesen auf GitHub:

- [Tutorial: ein Motorantrieb vom leeren Blatt bis zum PDF](docs/handbuch/de/tutorial-01-projekt.md)
- [Einstieg: der erste Schaltplan](docs/handbuch/de/01-einstieg.md)
- [Symbole und Betriebsmittel](docs/handbuch/de/04-symbole-betriebsmittel.md)
- [Drucken, Import und Export](docs/handbuch/de/12-import-export.md)
- [Grenzen und Annahmen](docs/handbuch/de/21-grenzen-annahmen.md), bitte vor dem ersten echten Projekt lesen
- [Alle Kapitel](docs/handbuch/de)

## Was wo liegt

| Ordner | Inhalt |
|---|---|
| `apps/desktop` | Das Programm selbst: Fenster, Menüs, Dialoge, Drucken und der Windows-Installer |
| `packages/core` | Fachlogik ohne Oberfläche: Projektmodell, Potenziale, Querverweise, Prüfregeln |
| `packages/symbols` | Die mitgelieferten Schaltzeichen |
| `packages/render` | Zeichnet Seiten für Bildschirm, SVG und Druck |
| `packages/db` | Projektdatei `.ecad` und Artikelstamm (SQLite) |
| `packages/reports` | Stückliste, Klemmenplan und weitere Berichte |
| `packages/io` | Import und Export: PDF, DXF, CSV, Excel, AutomationML, JSON |
| `docs` | Handbuch, Funktionsliste, Architektur und Entscheidungen |
| `examples` | Beispiele für eigene Erweiterungen |

Die Fachlogik ist von der Oberfläche getrennt, damit sie sich ohne Fenster testen lässt.

## Selbst bauen

Gebraucht werden Windows, Node ab 24.11 und pnpm ab 12.30.

```
pnpm install
pnpm --filter @ecad/desktop exec install-electron
pnpm dev
```

| Befehl | Zweck |
|---|---|
| `pnpm dev` | Programm im Entwicklungsmodus starten |
| `pnpm test` | automatische Tests |
| `pnpm run ci` | alle Prüfungen samt Oberflächentests |
| `pnpm dist` | Windows-Installer bauen |

Mehr dazu: [Architektur](docs/ARCHITECTURE.md), [Entscheidungen (ADR)](docs/adr), [Auslieferung](docs/AUSLIEFERUNG.md), [aktueller Stand](docs/STATUS.md), [Fahrplan](docs/ROADMAP.md).

## Daten und Rechte

- Das Programm sendet nichts ins Internet. Projekte, Artikel und Einstellungen bleiben auf dem Rechner.
- Schaltzeichen und Vorlagen sind selbst gezeichnet. Artikeldaten von Herstellern liegen nicht bei, Sie importieren Ihre eigenen.
- Lizenz: [Apache License 2.0](LICENSE). Hinweise zu Schrift und AutomationML: [NOTICE](NOTICE).

Entwickelt mit Claude Code.
