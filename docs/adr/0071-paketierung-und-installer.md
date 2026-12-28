# ADR 0071 – Paketierung mit electron-builder, Installer je Benutzer

Status: angenommen (M12-Planung, 2026-12-28; Kennung und Versionsnummer vom Anwender zu bestätigen)

## Kontext
Zielplattform ist Windows. Es gibt kein Zertifikat zum Signieren und keine Veröffentlichung. ADR 0004 hat die Wahl zwischen electron-builder und Electron Forge hierher verschoben.

| | electron-builder 26.18.0 (MIT) | Electron Forge 8.1.2 (MIT) |
|---|---|---|
| Installer je Benutzer ohne Adminrechte | NSIS, eingebaut | Squirrel oder WiX; NSIS nicht dabei |
| Dateizuordnung | Konfiguration | je Maker verschieden |
| Fuses | Option `electronFuses` | Plugin |
| Vorhandener Build mit electron-vite | wird nur verpackt | eigener Vite-Weg, müsste umgangen werden |

**Versuch am 2026-12-28:** `out/` als asar neben Electron 45.8.2 gelegt (nicht mit electron-builder gebaut) und 53 vorhandene E2E dagegen laufen lassen: Makros, Plugins, Sandbox, Artikel, Austausch, Revision, App. Alle grün. Worker, `node:sqlite`, Schrift und Sandbox laufen also aus dem Archiv. Nicht geprüft sind damit Fuses, die asar-Prüfsumme und das Verhalten bei `app.isPackaged`.

## Entscheidung
- **electron-builder**, exakt gepinnt, nur Entwicklungsabhängigkeit. Konfiguration in `apps/desktop/electron-builder.config.mjs`.
- **Keine `node_modules` im Paket.** Einzige externe Abhängigkeit von Main ist heute `i18next`; sie kommt ins Bundle. In das Archiv kommen nur `out/**` und eine kleine `package.json`. Damit spielen die Verknüpfungen von pnpm keine Rolle.
- **Electron aus dem Projekt** (`electronDist`), kein zweiter Download. Hilfsprogramme (NSIS) lädt electron-builder beim ersten Bau; `ELECTRON_BUILDER_CACHE` zeigt nach `tmp/`.
- **NSIS, ein Klick, je Benutzer** (`oneClick: true`, `perMachine: false`), Ziel `%LOCALAPPDATA%\Programs\ecad-studio`. Keine Adminrechte. Benutzerdaten bleiben beim Deinstallieren (`deleteAppDataOnUninstall: false`).
- **Kennungen, fest ab der ersten Weitergabe:** App-ID `ecadstudio.desktop`, eigene feste NSIS-GUID, Benutzerordner `%APPDATA%\ECAD Studio` (in Main gesetzt, unabhängig vom Produktnamen), ProgID `ECADStudio.Project` für `.ecad`.
- **Version 0.12.0.** Dies ist der erste installierbare Stand; die Prüfung auf einem zweiten PC und die Durchsicht der Fluid- und Verfahrenssymbole stehen aus. 1.0.0 folgt danach. Die Nummer steht nur in `apps/desktop/package.json`.
- **Fuses:** `runAsNode`, `enableNodeOptionsEnvironmentVariable`, `enableNodeCliInspectArguments`, `grantFileProtocolExtraPrivileges` aus; `enableEmbeddedAsarIntegrityValidation`, `onlyLoadAppFromAsar` an. `cookieEncryption` und `loadBrowserProcessSpecificV8Snapshot` bleiben aus: Es gibt keine Cookies, und der Snapshot kostet Startzeit. `wasmTrapHandlers` bleibt an.
- **Zwei Ausgaben aus demselben Archiv:** die Auslieferung und eine Testfassung. Playwright braucht `--inspect`, das die Auslieferung sperrt. Die Testfassung heißt `electron.exe`: Dann ist `app.isPackaged` falsch, die vorhandenen Testumlenkungen gelten, und am Produktcode ändert sich nichts. Beide `app.asar` müssen dieselbe SHA-256 haben. Was nur die Auslieferung zeigt, prüft der Selbsttest (ADR 0074).
- **Linux und macOS:** Konfiguration für AppImage bzw. dmg liegt bei, hier weder gebaut noch geprüft. Kein `deb`, weil es eine E-Mail-Adresse des Betreuers verlangt.
- **Keine persönlichen Angaben** in `author`, Herausgeber, Copyright-Feld oder Ressourcen; dort steht „ECAD Studio“.

## Was die Installation schreibt
Laut Vorlagen von app-builder-lib 26.18.0, alles unter dem angemeldeten Benutzer:
| Ort | Inhalt | Deinstallation |
|---|---|---|
| `%LOCALAPPDATA%\Programs\ecad-studio` | Programm | entfernt |
| `%LOCALAPPDATA%\ecad-studio-updater\installer.exe` | Kopie des Installers | **bleibt**, eigenes Makro entfernt sie |
| Startmenü und Desktop | je eine Verknüpfung | entfernt |
| `HKCU\Software\<GUID>` | Ort, Name der Verknüpfung | entfernt |
| `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\<GUID>` | Eintrag unter „Apps“ | entfernt |
| `HKCU\Software\Classes\ECADStudio.Project` | Symbol und Öffnen-Befehl | entfernt |
| `HKCU\Software\Classes\.ecad` | Verweis auf die ProgID | Standardwert **bleibt**, eigenes Makro entfernt ihn, wenn er noch auf uns zeigt |
| `%APPDATA%\ECAD Studio` | entsteht beim ersten Start | bleibt absichtlich |

Windows selbst merkt sich gestartete Programme und gewählte Standard-Apps an weiteren Stellen; das nimmt kein Installer zurück.

## Folgen
- Ohne Signatur zeigt Windows beim Start eines heruntergeladenen Installers „Der Computer wurde durch Windows geschützt“ (SmartScreen). Weiter geht es über „Weitere Informationen“ → „Trotzdem ausführen“. Ist „Smart App Control“ aktiv, kann Windows den Start ganz verweigern.
- Die asar-Prüfsumme schützt vor beschädigten Dateien. Gegen jemanden mit Schreibrecht im Programmordner hilft sie ohne Signatur nicht.
- Wechselt die GUID, liegen alte und neue Fassung nebeneinander.

Nachtrag (M12 T9): Bei `oneClick` heißt der Programmordner `ecad-studio` (aus dem Paketnamen), nicht `ECAD Studio`. Das bleibt so, weil der Anwender den Ordner nicht sieht und eine Änderung nur mit eigenen Vorlagen ginge.
