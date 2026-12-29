# Review M12 – Politur und Auslieferung

Stand: 2026-12-28, Diff `cb8b40c..9375475`. Grundlage: `docs/plans/M12.md`, ADR 0071–0080 mit Nachträgen, Contracts, CLAUDE.md. Versuche mit Wegwerfskripten, nicht Teil des Commits.

**Ausgeführt:**
- 1 038 Vitest-Tests der betroffenen Bereiche (118 Dateien): im ersten Lauf vier Ausfälle, während ein anderer Agent den Lasttest fuhr; im zweiten Lauf alle grün. Zwei der vier Ausfälle habe ich gesehen, beides Zeitbudgets (Netze 17,3 statt 15 ms, Berichtsstück 54 statt 50 ms). Die Namen der anderen zwei habe ich nicht festgehalten.
- Eigene Versuche zu Netzen, Umbruch, Diagnose, Aufräumplan und Zielordner des Installers.
- Sechsmal der Selbsttest der vorhandenen Auslieferung aus dem Worktree m12-t10 (Stand a12597b, älter als der geprüfte Stand).
- Bestandsaufnahme des Installationsskripts (`--inventory`, liest nur).

**Nicht ausgeführt:** Installer, Uninstaller, `installRun.mjs --run`, E2E, gesamte Testsuite, typecheck, lint. Bekannte laufende Arbeiten (Projekt-PDF, Berichtsstück, Loslassen, zwei wackelige Tests) sind nicht aufgeführt.

## Ergebnis
**Freigegeben mit Bedingungen** (unten). Kein kritischer Befund, ein wichtiger (W1). Einen Weg zu verlorenen Projektdaten in der App habe ich nicht gefunden.

## Kritisch
Keine.

## Wichtig

- **W1 `--cleanup` kann später echte Benutzerdaten löschen** (T9; `apps/desktop/scripts/installPlan.ts:132–146`, `installRun.mjs:161–194`). Der Eigentumsnachweis ist an drei Stellen zu schwach:

  | Ort | Geprüft wird | Lücke |
  |---|---|---|
  | `%APPDATA%\ECAD Studio` | Ordner jünger als der Laufbeginn | gilt auch noch Wochen später |
  | `.ecad` | Wert ist unsere ProgID | eine echte Installation trägt denselben Wert |
  | `ecad-studio-updater` | enthält nur `installer.exe` | bei echter Installation ebenso |

  **Ausgeführt** (nur `cleanupPlan`, nichts gelöscht): Lauf bricht nach Schritt 4 ab, danach wird das Programm richtig installiert und benutzt, dann `--cleanup`. Der Plan löscht den Benutzerordner mit Makros, Plugins, Artikelstamm und Arbeitskopien, dazu die Dateizuordnung und die Installer-Kopie. Registry-Schlüssel und Verknüpfungen der echten Installation verweigert er richtig.
  Die Liste bleibt nach einem Stromausfall liegen, aber auch, wenn nur der Temp-Ordner des Laufs gesperrt ist: `rmSync(work)` in Zeile 185 ist nicht abgesichert und steht vor dem Löschen der Liste. Der normale Lauf ist nicht betroffen.
  **Vorschlag:** Den Benutzerordner nur im selben Lauf löschen, bei `--cleanup` nur melden. Zeigt `installKey` oder der Öffnen-Befehl auf einen anderen Ordner oder ist `programsDefault` belegt, auch `.ecad` und `updaterDir` verweigern. Zeile 185 absichern. Test mit genau diesem Ablauf.

## Hinweise

**Paket und Sicherheit**
- **N1 `--remote-debugging-port` wirkt an der Auslieferung** (T3; `src/main/index.ts`; ausgeführt). Mit dem Schalter meldet die paketierte EXE `DevTools listening on ws://127.0.0.1:…`. Jedes lokale Programm könnte dann das Fenster samt `window.ecad` steuern. Dafür muss jemand das Programm mit dem Schalter starten; die Dateizuordnung reicht nur `"%1"` durch. Vorschlag: paketiert vor `ready` `remote-debugging-port` und `remote-debugging-pipe` entfernen, als Fall in `m12-package`.
- **N2 CSP ohne `form-action`** (T3; `appProtocol.ts:12`; gelesen). `default-src` deckt es nicht ab. Navigation ist ohnehin gesperrt. Zur Tiefe `form-action 'none'` ergänzen, wie in der Sandbox.
- **N3 Makro räumt auch beim Darüberinstallieren** (T9; `build/installer.nsh:12`; gelesen). `customUnInstall` läuft vor dem Entfernen der Dateien. Bricht die Aktualisierung danach ab („File is busy“), bleibt die alte Fassung ohne `.ecad`-Zuordnung. Bei `${isUpdated}` auslassen.
- **N4 `m12-package` wird ohne `release/` still übersprungen** (T10; `m12-package.e2e.ts`, `test.skip`). Vor der Weitergabe nachsehen, dass die Paketprüfungen wirklich liefen.

**Diagnose**
- **N5 Stapel bei nachträglich geänderter Fehlermeldung** (T4; `diagnostics/report.ts:36`; ausgeführt). Steht `message` nicht mehr im Stapel, wird der alte Text mit ausgewertet. Aus einer Textzeile `    at Kunde.Mueller (Halle Nord:7:7)` wird der Eintrag `Kunde.Mueller:7:7`. Das ist konstruiert, eine Stelle im Programm habe ich nicht gefunden. Fehlt die Meldung im Stapel, die Rahmen weglassen.

**Berichte**
- **N6 Maße mit Einheit werden doch getrennt** (T5; `packages/reports/src/columnFit.ts:10`; ausgeführt). ADR 0077 (Nachtrag) schließt das aus. Das Muster kennt nur `%`, `mm`, `m` und drei Großbuchstaben. In sehr schmalen Spalten trennt der Umbruch `1,5 mm²`, `12,5 kg`, `3 Stück`, `1 234,56` und `2025-12-28`. Eigene Beträge und Querschnitte schreibt das Programm ohne solche Einheit, betroffen sind freie Texte. Muster erweitern oder ADR genauer fassen.
- **N7 Berichte mischen beim Ziehen zwei Stände** (T7; `DocumentAdapter.ts:188–212`, `ReportPageService.ts:288`; ausgeführt). `settledSource` liefert den Zustand vor dem Ziehen, aber die Netze von jetzt (Zustand 0, Netze 1). Beginnt dabei eine Berechnung, passt das Ergebnis nicht zusammen. Es heilt sich beim Loslassen und beim Abbrechen, weil beides neu rechnet. Netze mit `settled` merken, wie es `App.tsx` für die Nebenfenster tut.

**Handbuch** (alle T8)
- **N8 Frist fehlt** (`20-installation-stoerungen.md:29`). Dass ein Stand 14 Tage nach dem ersten `Später` ohne weitere Frage gelöscht wird, steht nur mittelbar da. Ausdrücklich nennen.
- **N9 Aktualisieren bei laufendem Programm** (`:18`). Der Installer beendet ECAD Studio nach einer Rückfrage hart. Ungespeichertes gibt es danach nur über die Wiederherstellung. Hinweis „vorher speichern und schließen“.
- **N10 Stromausfall** (`21-grenzen-annahmen.md`). ADR 0073 nennt das Verhalten ungeprüft, das Handbuch schweigt.
- **N11 „KNX-Prinzip“** (`17-weitere-seitenarten.md:16`, auch im Kapitelkopf Zeile 6). Markenname im Produkt, CLAUDE.md verbietet das. Umschreiben, etwa „Zweidraht-Bus“.
- **N12 Tippfehler** (`en/03-installation.md:8`): „signed. for a file“.

**Offen beim Anwender**
- **N13 Vorname in `NOTICE`.** Liegt im Paket. Laut Plan wird der Installer ohne seine Entscheidung nicht weitergegeben.

## Geprüft und in Ordnung
- **Wiederherstellung:** Begleitdatei „geändert“ steht vor der ersten Änderung auf der Platte. Die alte Kopie wird erst gelöscht, wenn die neue samt Begleitdatei steht. Gespeichert wird nie von selbst, Rückfrage und Migrationssicherung bleiben erhalten. Aufgeräumt wird nach dem Angebot und nur, was beim Start schon da war.
- **Packen im Worker:** Die Sitzung hält Änderungen an, der Zähler wird vorher und nachher verglichen, der Worker liest in einer Transaktion.
- **Öffnen per Aufrufzeile:** nur vorhandene `.ecad`, nach der Wiederherstellung, mit Rückfrage. Dieselbe Datei bleibt offen, wie sie ist. Eine freigegebene Revision ändert daran nichts.
- **`app://`, Fenster, IPC:** feste Dateiliste, Absender nur das Hauptframe von `index.html`, Handbuch- und Textfenster ohne Preload, Markdown nur als Textknoten, Bilder und Verweise nur nach Muster.
- **Test-Haken:** `ECAD_USER_DATA_DIR`, `ECAD_E2E_*` und `ELECTRON_RENDERER_URL` hängen auch im gebauten Archiv an `app.isPackaged`. `ECAD_LOG_LEVEL` wirkt paketiert, ändert aber nur das Protokoll.
- **Netze:** Engine gleich der vollständigen Berechnung über 1 486 eigene Zufallsschritte mit zwölf anderen Startwerten, auch bei mehreren Änderungen zwischen zwei Abfragen.
- **Zwischenbild:** wird bei Inhalt, Layer, Raster, Größe und Pixeldichte verworfen; nach der Geste folgt das volle Bild (gelesen, Tests grün).
- **Material:** Längen in 1/100 mm, Menge in 1/1000 m, gerundet auf 1 mm je Schrank und Profil. Stück und Meter getrennt, Zubehör eine Ebene wie sonst.
- **Paketinhalt:** nur `out/**` und `package.json`; außer `NOTICE` keine persönlichen Angaben, keine Quellkarten. EXE und Installer nennen nur „ECAD Studio“.
- **Lizenzen:** ausgeliefert i18next, react, react-dom, react-i18next, scheduler und Hilfscode von rolldown (alle MIT), dazu Electron, Chromium, Schrift. Werkzeuge außerhalb der Liste im Plan: argparse (Python-2.0), truncate-utf8-bytes (WTFPL), lightningcss (MPL-2.0), caniuse-lite (CC-BY-4.0); nichts davon wird ausgeliefert.
- **Handbuch gegen Code:** alle Startwerte des Schranks stimmen, ebenso die Aussagen zu Schutzleiter, Kabeln im Füllgrad und Material. Keine Normtexte gefunden. Drei von 21 Bildern angesehen, ohne persönliche Angaben. Die Kapitel sind gelesen, aber nur stichprobenartig am Code geprüft.

## Freigabe des Installationslaufs
**Ja**, für `installRun.mjs --run` nach Zustimmung des Anwenders. Begründung:
- Alle 22 betrachteten Orte sind auf diesem PC frei, es läuft keine Fassung (`--inventory`, 2026-12-28).
- Der Lauf beginnt nur bei freien Orten und deinstalliert über den eigenen Uninstaller. Der löscht nur seinen Installationsordner und die eigenen Einträge.
- Der Zielordner mit Leerzeichen („E-CAD 2.0“) kommt richtig an. Geprüft mit einem kleinen NSIS-Programm aus derselben Vorlage, das nur den Pfad in eine Datei schreibt.
- Der Selbsttest mit bereinigter Umgebung war sechsmal `ok`, ließ jedes Mal die Testdatei für Schritt 4 liegen und legte `%APPDATA%\ECAD Studio` nicht an.

Nicht belegt: Registry-Teil des NSIS-Makros (nur gelesen), Doppelklick-Schritt, Verhalten der Deinstallation.

Auflagen:
1. Installer aus dem Endstand neu bauen, zuerst `--dry-run`.
2. ECAD Studio währenddessen nicht starten, auch nicht aus dem Quelltext; keine E2E gleichzeitig.
3. Bis W1 behoben ist: nach einem abgebrochenen Lauf sofort `--cleanup`, **nie** nach einer echten Installation auf diesem PC. Danach prüfen, dass `tmp/m12/install-run/journal.json` weg ist.

## Bedingungen der Freigabe
1. W1 beheben, bevor das Programm auf diesem PC richtig installiert wird.
2. N13 entscheiden, bevor der Installer weitergegeben wird.
3. N8, N9, N11 und N12 vor dem letzten Bau, weil das Handbuch im Paket liegt. N1 im selben Zug empfohlen.
4. Nach den Rückläufern gesamte Suite, typecheck und lint, dann `m12-package` und Selbsttest gegen den neuen Bau.
5. „Installer läuft auf sauberem System“ bleibt offen bis zur Prüfung auf dem zweiten PC.

---

# Nachtrag – zweiter Gang (2026-12-29)

Geprüft: `be28552..70e40b6` (main eingespielt). Versuche mit Wegwerfskripten. **Nicht ausgeführt:** Fensterläufe, Selbsttest oder Installer eines neuen Baus, gesamte Suite, typecheck, lint. `testWindow.ts` ist seit dem ersten Gang unverändert und war dort enthalten.

Vitest der betroffenen Bereiche (190 Dateien, 1 523 Tests), während die Endabnahme lief: alle grün bis auf ein Zeitbudget, das längste Berichtsstück (68,6 statt 50 ms). Allein wiederholt: grün (3 von 3).

## Befunde aus dem ersten Gang
| Befund | Stand | Nachweis |
|---|---|---|
| W1 Aufräumen | behoben | Ablauf nachgestellt, siehe unten |
| N1 Fernsteuerung | behoben, am Paket nicht selbst geprüft | Schalter werden vor `ready` entfernt, auch im vorhandenen Bau; der neue Fall in `m12-package` prüft Port und Pipe |
| N2 `form-action` | behoben | Kopf und beide Seiten |
| N3 NSIS-Makro | behoben (gelesen) | Zuordnung bleibt beim Darüberinstallieren |
| N4 stilles Überspringen | behoben | Hinweis in der Testliste |
| N5 Stapel | behoben | nur eigene Bündeldateien, sonst keine Rahmen |
| N6 Werte mit Einheit | behoben | Muster erweitert, Tests |
| N7 gemischte Stände | behoben | Netze gehören jetzt zum ruhenden Stand |
| N8–N12 Handbuch | behoben | gelesen |
| N13 `NOTICE` | behoben | „Copyright 2026 ECAD Studio“, auch im vorhandenen Bau |

## Neuer Code
- **Installationsskript:** `installRun.mjs` vollständig gegen einen nachgestellten Rechner laufen lassen (echte Dateien in einem eigenen Ordner mit Leerzeichen, Registry, Setup und Programm ersetzt).

  | Fall | Ergebnis |
  |---|---|
  | normaler Lauf | Schritte 1–6 ohne Abweichung, nichts übrig, Liste weg |
  | Fehler in erstem Setup, Selbsttest, Fenster, zweitem Setup, Uninstall | jeweils abgebrochen, nichts übrig, Liste weg |
  | hart beendet an drei Stellen, dann `--cleanup` | alles Eigene weg, Benutzerordner bleibt und wird gemeldet |
  | danach echte Installation, dann `--cleanup` | üblicher Ordner: nichts verändert. Benutzerdaten in allen sechs Fällen unversehrt; Rest siehe N14 |

- **`patchedMap.ts`, Editor:** Die Sicht teilt nur unveränderliche Tabellen, frühere Stände bleiben. Abschluss, Abbruch, Undo und Redo liefern den richtigen Stand, nach dem Abschluss immer eine echte Tabelle (ausgeführt). Reihenfolge wie bei einer Kopie. Gespeichert werden weiter nur Änderungssätze, nie die Sicht.
- **JSON-Import in Stücken:** Acht Golden-Projekte und eines mit 10 560 Objekten kommen vollständig und gleich an. Fehler im letzten Stück: Import abgelehnt, das bisherige Projekt bleibt offen, keine zweite Arbeitskopie (ausgeführt).
- **Querverweise:** Zwischenspeicher je Zustand gleich der Berechnung ohne ihn, 252 Objekte in umgekehrter Reihenfolge (ausgeführt).
- **Berichte in Stücken, `ruleCheckView.ts`, `ReportTree`, `piecewisePdf`:** gelesen, Tests grün. Sortieren in Teilstücken ist stabil, Export wartet auf den fertigen Stand, Meldungstexte hängen an Meldung und Sprache.

## Neue Hinweise
- **N14 Zehn-Minuten-Fenster bei `--cleanup`** (T9; `installRun.mjs`, `arm`; ausgeführt). Wird der PC während eines Setup-Schritts hart beendet und das Programm innerhalb von zehn Minuten in denselben Ordner neu installiert, deinstalliert `--cleanup` diese neue Fassung. Benutzerdaten bleiben. Praktisch kaum erreichbar, keine Änderung nötig.
- **N15 Projektwechsel während der Exportvorbereitung** (T3; `ExchangeHost.tsx:117–142`; gelesen). Der Dialog sperrt das Bearbeiten, nicht aber das Menü „Öffnen“ oder einen Doppelklick auf eine `.ecad`. Danach träfe der alte Zeichenstand auf Berichtsseiten des neuen Projekts. Nach dem Warten den Stand vergleichen und sonst abbrechen.
- **N16 Sicht bleibt nach „hin und zurück, Abbruch“** (T6; `editor.ts`, `rollback`; ausgeführt). Hebt sich das Ziehen genau auf und wird dann verworfen, bleibt die Sicht bis zur nächsten Änderung bestehen. Der Inhalt stimmt, also nur Abweichung vom Kommentar. `materializeState` auch dort.
- **N17 Verrutschter Listenpunkt** (T8; `21-grenzen-annahmen.md`, letzte Zeile). „Keine geprüfte Fassung für Linux und macOS“ steht jetzt unter „Große Projekte“. Nach oben in die Liste.

Keine Regression gegenüber dem ersten Stand gefunden.

## Freigabe
**Ja**, M12 ist freigegeben. Offen bleiben: Endabnahme des Orchestrators mit gesamter Suite, typecheck, lint, E2E und `m12-package` gegen den endgültigen Bau, dazu die Prüfung auf dem zweiten PC. N15 bis N17 dürfen folgen; N17 am besten vor dem letzten Bau.

## Freigabe des Installationslaufs
**Ja.** Alle 22 Orte sind frei, nichts läuft, keine alte Liste (`--inventory`, 2026-12-29). Auflagen:
1. Im Hauptcheckout liegt noch kein Installer: `dist` und `installBuild.mjs` aus dem Endstand, dann `--dry-run`, dann `--run`.
2. Währenddessen kein ECAD Studio (auch nicht aus dem Quelltext) und keine E2E. Anwender vorher sagen, dass kurz ein Fenster aufgeht und der PC an bleiben muss.
3. Bricht der Lauf hart ab: `--cleanup`, danach `%APPDATA%\ECAD Studio` ansehen und von Hand entfernen, sonst beginnt der nächste Lauf nicht.

Weiterhin erst durch den Lauf selbst belegt: Registry-Teil des NSIS-Makros, Doppelklick, echte Deinstallation.
