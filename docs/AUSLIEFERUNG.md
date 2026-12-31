# Auslieferung

Grundlage: ADR 0071 (Paket), 0074 (Selbsttest), 0079 (Aktualisierung).

## Prüfanleitung für den zweiten PC

Dauer etwa 20 Minuten. Gebraucht wird ein PC mit Windows (64 Bit), auf dem ECAD Studio noch nie war, und die Datei `ECAD Studio Setup 0.16.0.exe`. Die Prüfsumme (SHA-256, eine lange Zeichenfolge) bekommen Sie getrennt von der Datei.

| Nr. | Das tun Sie | Erwartet | Ja / Nein |
|---|---|---|---|
| 1 | Datei übertragen (USB-Stick oder Netzlaufwerk) und auf den Desktop legen. | Die Datei ist da, etwa 107 MB. | ☐ / ☐ |
| 2 | Startmenü, „PowerShell“ öffnen, eingeben: `Get-FileHash "$HOME\Desktop\ECAD Studio Setup 0.16.0.exe"` (liegt der Desktop in OneDrive: Datei nach `Downloads` legen und den Pfad anpassen). | Die Zeile „Hash“ stimmt mit Ihrer Prüfsumme überein. Wenn nicht: hier abbrechen. | ☐ / ☐ |
| 3 | Datei doppelklicken. Erscheint „Der Computer wurde durch Windows geschützt“: `Weitere Informationen`, dann `Trotzdem ausführen`. | Die Warnung kann erscheinen, das Programm ist nicht signiert. Keine Frage nach einem Administrator-Kennwort. | ☐ / ☐ |
| 4 | Warten. | Nach der Installation startet ECAD Studio. Auf dem Desktop und im Startmenü gibt es „ECAD Studio“. | ☐ / ☐ |
| 5 | ECAD Studio schließen. `Windows-Taste + R`, die Zeile unten einfügen, `OK`. Eine Minute warten, dann die Datei `selbsttest.json` auf dem Desktop mit dem Editor öffnen. | Ziemlich weit oben steht `"ok": true`. | ☐ / ☐ |
| 6 | ECAD Studio starten. Erscheint die Führung durch das Programm, mit `Überspringen` beenden. `Datei › Neu`, dann `Einfügen › Symbol …`, ein Symbol wählen und auf das Blatt klicken, `Esc`. `Datei › Speichern unter …`, als `Pruefung.ecad` auf den Desktop. | Das Symbol ist auf dem Blatt, die Datei liegt auf dem Desktop. | ☐ / ☐ |
| 7 | `Datei › Exportieren › Projekt als PDF …`, speichern, PDF öffnen. | Das PDF zeigt das Blatt mit dem Symbol. | ☐ / ☐ |
| 8 | ECAD Studio schließen, `Pruefung.ecad` doppelklicken. | ECAD Studio startet und zeigt das Projekt. | ☐ / ☐ |
| 9 | ECAD Studio schließen. Windows-Einstellungen › Apps › Installierte Apps › „ECAD Studio“ › Deinstallieren. | Programm, Desktop-Symbol und Startmenü-Eintrag sind weg. `Pruefung.ecad` ist noch da. | ☐ / ☐ |

Zeile für Schritt 5:

```
"%LOCALAPPDATA%\Programs\ecad-studio\ECAD Studio.exe" --self-test="%USERPROFILE%\Desktop\selbsttest.json"
```

Absichtlich bleibt der Ordner `%APPDATA%\ECAD Studio` mit Ihren Einstellungen, Makros und dem Artikelstamm. Bei einem „Nein“ notieren Sie die Schrittnummer und was Sie gesehen haben; `selbsttest.json` enthält keine Dateipfade und kann weitergegeben werden. Verweigert „Smart App Control“ den Start ganz, ist die Prüfung auf diesem PC nicht möglich.

PC: ____________ Windows-Fassung: ____________ Datum: ____________

## Bauen

Auf Windows, im Projektordner, mit Node ab 24.11 und pnpm:

```
pnpm install
pnpm --filter @ecad/desktop exec install-electron
pnpm --filter @ecad/desktop dist
node apps/desktop/scripts/installBuild.mjs
```

- Ergebnis: `apps/desktop/release/ECAD Studio Setup <Version>.exe`, daneben `win-unpacked/` mit demselben Inhalt. Die Version steht nur in `apps/desktop/package.json`.
- Der erste Bau lädt die Hilfsprogramme von electron-builder nach `tmp/electron-builder-cache`.
- Prüfsumme für die Weitergabe: `Get-FileHash "apps\desktop\release\ECAD Studio Setup <Version>.exe"`. Sie gilt für genau diesen Bau.
- Vor der Weitergabe: `pnpm --filter @ecad/desktop dist:e2e`, die Tests `m12-package` und der Installationslauf.

## Installationslauf auf dem Entwicklungsrechner

```
node apps/desktop/scripts/installRun.mjs --dry-run   # liest nur
node apps/desktop/scripts/installRun.mjs --run       # installiert, prüft, deinstalliert
node apps/desktop/scripts/installRun.mjs --cleanup   # nur nach einem abgebrochenen Lauf
```

`--run` schreibt in Startmenü, Desktop, HKCU, `%LOCALAPPDATA%` und `%APPDATA%\ECAD Studio` und öffnet kurz ein sichtbares Fenster (`--without-window` lässt diesen Schritt weg). Er beginnt nur, wenn keiner dieser Orte schon belegt ist, und löscht nur, was er selbst angelegt hat. `--cleanup` löscht `%APPDATA%\ECAD Studio` nie, sondern meldet den Ordner nur; liegt inzwischen eine andere Installation vor, ändert es gar nichts. Während des Laufs ECAD Studio nicht starten, auch nicht aus dem Quelltext. Das Protokoll liegt in `tmp/m12/install-run/protokoll.txt`.

Der Lauf zeigt nicht: fehlende Systembibliotheken, SmartScreen, Virenscanner, andere Benutzer, andere Windows-Fassungen. Dafür ist die Prüfanleitung da.

## Linux und macOS

Die Konfiguration für AppImage (Linux) und dmg (macOS) liegt in `apps/desktop/electron-builder.config.mjs`. Beide sind **nicht gebaut und nicht geprüft**. Ein dmg lässt sich nur auf einem Mac bauen.
