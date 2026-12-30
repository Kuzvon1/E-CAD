# ADR 0004 – Electron-Build (electron-vite) und Sicherheitsmodell

Status: angenommen (M0, 2026-12-18)

## Kontext
`apps/desktop` ist Electron + React + Vite (CLAUDE.md). Es braucht drei Bundles (Main, Preload, Renderer), Dev-Server mit Hot Reload und einen Produktions-Build. Der Renderer zeigt später Projektdaten, die aus fremden Dateien stammen können (Import), und ist daher als nicht vertrauenswürdig zu behandeln.

Optionen für das Build-Tooling: electron-vite 6.0 (MIT, Peer `vite ^6 || ^7 || ^8`, gepflegt, letzte Veröffentlichung 2026-10), Vite + eigene Skripte, Electron Forge mit Vite-Plugin.

## Entscheidung
**Build:** `electron-vite` 6 mit Vite 8 und `@vitejs/plugin-react`. Struktur `apps/desktop/src/{main,preload,renderer,shared}`. Electron in exakt gepinnter Version (`45.8.2` zum Zeitpunkt der Entscheidung). Packaging/Installer ist nicht Teil von M0 (Entscheidung electron-builder vs. Forge in M12 per ADR).
- Main als ESM; **Preload als CommonJS-Bundle** (sandboxed Preloads können kein ESM laden).
- `node:sqlite` und alle Node-Builtins sind im Main-Bundle extern; `@ecad/*`-Workspace-Pakete werden mitgebündelt (sie sind TS-Quelltext).
- `shared/` enthält nur prozessneutralen Code (z. B. i18n-Ressourcen), keinen Node- und keinen DOM-Zugriff.

**Sicherheit (verbindlich für jedes BrowserWindow):**
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, kein `allowRunningInsecureContent`, kein `webviewTag`.
- Preload exponiert über `contextBridge` genau ein eingefrorenes Objekt `window.ecad` vom Typ `EcadApi` (Contract `ipc.ts`), keine generischen `invoke(channel, …)`-Durchreicher, kein `ipcRenderer` selbst.
- Main registriert Handler nur für Kanäle aus `IpcInvokeChannels`/`IpcSendChannels`; jeder Payload läuft durch den passenden Validator (`IpcRequestValidators`) und der Absender wird geprüft (`event.senderFrame` gehört zum eigenen Hauptfenster und hat die erwartete URL/Herkunft).
- Renderer übergibt nie Dateipfade; Dateidialoge nur in Main.
- Content-Security-Policy im Renderer-HTML: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` (im Dev-Modus um den Vite-Dev-Server ergänzt).
- Navigation und neue Fenster blockieren (`will-navigate` → `preventDefault`, `setWindowOpenHandler` → `deny`), Berechtigungsanfragen (`session.setPermissionRequestHandler`) ablehnen.
- Keine Netzwerkzugriffe zur Laufzeit (Offline-first); in Produktion lädt der Renderer nur lokale Dateien.
- `app.requestSingleInstanceLock()` – eine Instanz; spätere Dateiöffnungen per Doppelklick gehen an die laufende Instanz (Dateizuordnung erst mit Installer, M12).

**E2E:** Playwright `_electron.launch` gegen den Produktions-Build; Dialoge werden im Test über `electronApp.evaluate` in Main ersetzt (kein Testcode im Produktionsbundle nötig). Zusätzlich darf Main eine Umgebungsvariable `ECAD_USER_DATA_DIR` auswerten, damit Tests ein temporäres Benutzerverzeichnis nutzen.

## Folgen
- Wenige Abhängigkeiten, Standard-Struktur, die Fachagents kennen.
- Der Preload muss bei jeder Contract-Erweiterung mitgezogen werden; der Typ `EcadApi` sorgt dafür, dass Lücken beim Typecheck auffallen.
- Electron-Fuses, Code-Signierung und Auto-Update folgen mit M12.

Hinweis (M11): Für Plugins gibt es ein zweites, verstecktes Fenster mit denselben Einstellungen, eigener Sitzung und eigenem Preload (ADR 0068). Die Regeln oben und die CSP der App bleiben unverändert.

Hinweis (M12): `frame-ancestors` wirkt in einer Meta-CSP nicht. Ab M12 lädt die Oberfläche über `app://` mit CSP im HTTP-Kopf (ADR 0072). Paketierung und Fuses: ADR 0071.

Hinweis (M15): Zum Drucken gibt es ein weiteres verstecktes Fenster ohne Preload und ohne JavaScript, mit eigener Sitzung (ADR 0092). Die Regeln oben bleiben.
