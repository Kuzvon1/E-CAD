# Feature-Matrix

Status: ☐ offen · ◐ in Arbeit · ☑ fertig. Priorität: P0 Kern, P1 wichtig, P2 sinnvoll, P3 später. MS = Meilenstein.

## Fundament (M0)
| Feature | Prio | MS | Status |
|---|---|---|---|
| Monorepo, TS strict, Lint, Tests, lokales CI (`pnpm run ci`) | P0 | M0 | ☑ |
| Electron-Shell (sicher konfiguriert), Menü Datei, i18n de/en, Logging | P0 | M0 | ☑ |

## Projekt und Struktur
| Feature | Prio | MS | Status |
|---|---|---|---|
| Projektdatei (.ecad, SQLite, Migrationen) | P0 | M0 | ☑ |
| Strukturkennzeichen Anlage/Ort/Funktion (=, +, -) | P0 | M1 | ☑ |
| Seitenbaum, Seitentypen, Seitenformate A4–A0 | P0 | M1 | ☑ |
| Zeichnungsrahmen und Schriftfeld mit Feldern | P0 | M1 | ☑ |
| Projektvorlagen, Projekteigenschaften | P1 | M1 | ☑ |
| Mehrsprachige Texte, Übersetzungsmanager | P2 | M10 | ☑ |

## Zeichnen und Bearbeiten
| Feature | Prio | MS | Status |
|---|---|---|---|
| Zoom/Pan/Raster/Fang, Auswahl, Mehrfachauswahl | P0 | M1 | ☑ |
| Undo/Redo (Command-Pattern) | P0 | M1 | ☑ |
| Grafikprimitive und Bemaßung | P0 | M1 | ☑ |
| Layer und Sichtbarkeiten | P1 | M1 | ☑ |
| Kopieren/Einfügen über Seiten, Spiegeln, Drehen | P0 | M2 | ☑ |
| Suchen/Ersetzen über das Projekt | P1 | M6 | ☑ |
| Navigator, Eigenschaftenfenster | P0 | M2 | ☑ |

## Symbole und Betriebsmittel
| Feature | Prio | MS | Status |
|---|---|---|---|
| Symbolformat mit Anschlusspunkten und Varianten | P0 | M2 | ☑ |
| Symbolbibliothek IEC 60617 (≥150 Symbole) | P0 | M2 | ☑ |
| Symbol-Editor | P1 | M2 | ☑ |
| Betriebsmittelkennzeichnung (IEC 81346) und Auto-BMK | P0 | M2 | ☑ |
| Mehrere Symbole pro Betriebsmittel | P0 | M2 | ☑ |
| Betriebsmittel-Eigenschaften, Funktionsdefinitionen | P1 | M2 | ☑ |

## Leitungen und Potenziale
| Feature | Prio | MS | Status |
|---|---|---|---|
| Leitungen ziehen, Knoten, Abzweige, Auto-Routing | P0 | M3 | ☑ |
| Potenzialverfolgung, Netzliste | P0 | M3 | ☑ |
| Sprungmarken und Potenzialverbinder | P0 | M3 | ☑ |
| Leitungsnummerierung, Querschnitt, Farbe | P0 | M3 | ☑ |
| Regelprüfung Basis | P1 | M3 | ☑ |

## Querverweise und Pfade
| Feature | Prio | MS | Status |
|---|---|---|---|
| Strompfade und Pfadraster | P0 | M4 | ☑ |
| Automatische Querverweise Spule↔Kontakte | P0 | M4 | ☑ |
| Kontaktspiegel, Navigation per Klick | P1 | M4 | ☑ |

Hinweis M4: Feld „Strompfade“ im Seitendialog (P2) fehlt noch; die Spaltenzahl lässt sich bisher nur über die Schriftfeldvorlage (`zones.columnCount`, Import) einstellen.

## Klemmen, Stecker, Kabel
| Feature | Prio | MS | Status |
|---|---|---|---|
| Klemmenleisten, Brücken, Zubehör | P0 | M5 | ☑ |
| Steckverbinder mit Pins | P1 | M5 | ☑ |
| Kabelverwaltung (Adern, Schirm) | P1 | M5 | ☑ |
| Klemmenplan, Kabelplan, Verbindungsliste | P0 | M5 | ☑ |

Hinweis M5: Berichte als Fenster mit Vorschau und Export PDF/CSV (immer aktuell); Berichtsseiten im Seitenbaum folgen in M6. Zusätzlich: Schaltplanseiten als PDF (ohne Lesezeichenbaum, Vollausbau M9).

## Artikel und Berichte
| Feature | Prio | MS | Status |
|---|---|---|---|
| Artikeldatenbank, CSV/XLSX-Import, ECLASS-Feld | P0 | M6 | ☑ |
| Artikelzuordnung, Zubehör, Varianten | P0 | M6 | ☑ |
| Stückliste, Betriebsmittelliste | P0 | M6 | ☑ |
| Inhaltsverzeichnis, Deckblatt automatisch | P0 | M6 | ☑ |
| Anpassbare Berichtsvorlagen | P1 | M6 | ☑ |

Hinweis M6: Artikelstamm als eigene Datei `*.ecadparts`, benutzte Artikel als Kopie im Projekt; Berichtsseiten (Stückliste, Betriebsmittelliste, Inhaltsverzeichnis, Deckblatt, Klemmen-/Kabelplan, Verbindungsliste) als berechnete Seiten im Seitenbaum mit Blattzählung; Vorlagen austauschbar als `*.ecadreport.json`. XLSX-Export und Excel-Roundtrip: M9.

## SPS und Bus
| Feature | Prio | MS | Status |
|---|---|---|---|
| SPS-Racks, Karten, Kanäle | P1 | M7 | ☑ |
| E/A-Adressierung und Symbolik | P1 | M7 | ☑ |
| SPS-Belegungsliste, Export | P1 | M7 | ☑ |
| Busteilnehmer, Topologie-Übersicht | P2 | M7 | ☑ |

Hinweis M7: Sensor/Aktor je Kanal wird aus den Netzen berechnet. Austausch als CSV und AutomationML mit Rückimport in ECAD Studio; fremde AML-Dateien nach AR APC ab M9. Bus als Liste je Netzwerk, keine gezeichnete Topologie.

## Schaltschrank
| Feature | Prio | MS | Status |
|---|---|---|---|
| Montageplatte, Hutschiene, Kanäle (2D) | P1 | M8 | ☑ |
| Bauteilplatzierung mit Maßen, Kollisionsprüfung | P1 | M8 | ☑ |
| Kanalfüllgrad, Beschriftungsliste | P2 | M8 | ☑ |
| Verdrahtungsliste für Montage | P1 | M8 | ☑ |
| 3D-Schaltschrank | P3 | M11+ | ☐ |

Hinweis M8: Leitungslängen sind geschätzt, Potenzialketten sind Vorschläge (PE und PEN nie als Kette), der Füllgrad rechnet ohne Feldkabel. Schienen und Kanäle stehen seit M12 in der Stückliste, sobald ihnen ein Artikel zugewiesen ist.

## Import/Export
| Feature | Prio | MS | Status |
|---|---|---|---|
| PDF-Export (vektor, Bookmarks) | P0 | M9 | ☑ |
| DXF Import/Export | P1 | M9 | ☑ |
| AutomationML/CAEX | P2 | M9 | ☑ |
| Excel-Roundtrip | P2 | M9 | ☑ |
| JSON-Diff-Format (git-freundlich) | P1 | M9 | ☑ |

Hinweis M9: Der DXF-Import liefert nur Linien und Texte, keine Leitungen (ADR 0052). Seiten auch als SVG und PNG, Montageflächen 1:1 als DXF. Excel-Roundtrip gilt für Beschriftungen, Berichte gibt es als XLSX. AutomationML in zwei Profilen: eigenes (verlustfrei) und nach AR APC 1.4.0 des AutomationML e. V.; mit CAD- und SPS-Programmen noch nicht erprobt.

## Qualität und Zusammenarbeit
| Feature | Prio | MS | Status |
|---|---|---|---|
| Vollständige Regelprüfung, eigene Regeln | P1 | M10 | ☑ |
| Revisionen, Änderungsverfolgung | P1 | M10 | ☑ |
| Mehrbenutzer (Sperren/Merge), Rechte | P2 | zurückgestellt | ☐ |

Hinweis M10: Mehrbenutzer und Rollen braucht der Anwender vorerst nicht (2026-12-23, ADR 0061, 0062). Die Norm-Regeln sind vereinfachte Hinweise, kein Nachweis der Normeinhaltung. Übersetzt wird mit einem Wörterbuch je Projekt, ohne Netzdienst.

## Erweiterungen
| Feature | Prio | MS | Status |
|---|---|---|---|
| Makros und Fensterschablonen | P1 | M11 | ☑ |
| Einzeiler/Übersichtsplan | P2 | M11 | ☑ |
| Fluidtechnik (ISO 1219), P&ID | P3 | M11 | ☑ |
| Gebäudeautomation (KNX) | P3 | M11 | ☑ |
| Plugin-API und Skripting | P2 | M11 | ☑ |

Hinweis M11: Übersichtsplan, Fluidplan und Fließbild zählen nie zur Verdrahtung (ADR 0066). P&ID heißt Zeichnen mit Betriebsmitteln, ohne Berechnung und Messstellenlisten. Die Gestalt der Fluid- und Verfahrenssymbole ist öffentlich nicht belegt und braucht eine fachliche Durchsicht. Plugins haben keinen Zugriff auf Dateien und Internet.

## Auslieferung und Politur
| Feature | Prio | MS | Status |
|---|---|---|---|
| Große Projekte (500 Seiten, 76 500 Objekte) | P1 | M12 | ☑ |
| Schienen und Kanäle in der Stückliste | P2 | M12 | ☑ |
| Tastaturbedienung, Bedienhilfen, Kürzelübersicht | P1 | M12 | ☑ |
| Handbuch im Programm (F1, Suche, Bilder) | P1 | M12 | ☑ |
| Wiederherstellung nach Absturz | P1 | M12 | ☑ |
| Absturzprotokoll und Diagnosepaket (nur lokal) | P2 | M12 | ☑ |
| Installer Windows, `.ecad` per Doppelklick | P1 | M12 | ☑ |
| Installer Linux und macOS | P3 | M12 | ☐ |
| Automatische Aktualisierung | P3 | nur Konzept | ☐ |

Hinweis M12: Der Windows-Installer lief auf dem Entwicklungsrechner vollständig durch, die Prüfung auf einem zweiten PC steht aus (`docs/AUSLIEFERUNG.md`). Er ist nicht signiert. Linux und macOS sind nur konfiguriert, weder gebaut noch geprüft. Bedienhilfen ohne Prüfung mit einem Bildschirmvorleser.

## Zeichnen ohne Handarbeit (M13)
| Feature | Prio | MS | Status |
|---|---|---|---|
| Kontakte automatisch nummerieren | P1 | M13 | ☑ |
| Texte an Symbolen, Leitungen und Verbindern verschieben | P1 | M13 | ☑ |
| Symbol in eine Leitung setzen, Löschen und Leitung schließen | P1 | M13 | ☑ |
| Fluchtende Anschlüsse automatisch verbinden | P1 | M13 | ☑ |
| Seiten blättern mit Bild auf und Bild ab | P2 | M13 | ☑ |

## Artikel mit Funktionen (M14)
| Feature | Prio | MS | Status |
|---|---|---|---|
| Funktionen am Artikel (Kontakte, Anschlüsse, Symbole) | P1 | M14 | ☑ |
| Funktionen eingeben: Editor, neutrale Vorlagen, Import | P1 | M14 | ☑ |
| Gerät aus dem Artikel einfügen | P1 | M14 | ☑ |
| Kontakte aus dem Vorrat des Artikels | P1 | M14 | ☑ |
| Freie Kontakte im Kontaktspiegel, Prüfregeln zu Funktionen | P1 | M14 | ☑ |
| Artikel vorschlagen und tauschen | P2 | M14 | ☑ |
| Klemmentyp mit Funktion je Ebene | P2 | M14 | ☑ |
| Wahlschalter mit gemischten Kontakten | P2 | M14 | ☑ |

## Ausgabe, Vorlagen, Bibliotheken (M15)
| Feature | Prio | MS | Status |
|---|---|---|---|
| Pläne drucken mit Vorschau | P1 | M15 | ☑ |
| PDF mit anklickbaren Verweisen | P1 | M15 | ☑ |
| Schriftfeld-Editor | P1 | M15 | ☑ |
| Firmenlogo und Bilder (PNG, JPEG) | P1 | M15 | ☑ |
| Symbolbibliotheken dauerhaft und eigene Bibliotheken | P1 | M15 | ☑ |
| Makros umbenennen, verschieben und bearbeiten | P2 | M15 | ☑ |
| Mehrere Seiten in Reitern | P2 | M15 | ☑ |

Hinweis M13 bis M15: Auftrag vom 2026-12-29. M13 und M14 sind fertig (2026-12-30), M15 ist fertig (2026-12-31). Vorgabe: `docs/plans/M13-M15-VORGABE.md`. Prioritäten sind ein Vorschlag, die Vorgabe nennt keine.

## Einstieg in das Programm (0.16.0)
| Feature | Prio | MS | Status |
|---|---|---|---|
| Führung beim ersten Start | P1 | – | ☑ |
| Ausführliches Tutorial an einem Beispielprojekt | P1 | – | ☑ |

Hinweis: Auftrag des Anwenders vom 2026-12-31, ohne eigenen Meilenstein. Das Tutorial gibt es nur auf Deutsch.
