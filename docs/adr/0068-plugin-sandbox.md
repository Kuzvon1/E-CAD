# ADR 0068 – Plugins laufen in einem eigenen, abgeschotteten Prozess

Status: angenommen (M11-Planung, 2026-12-23; durch Versuch belegt)

## Kontext
Plugins sind fremder Programmcode. Er darf weder Dateien noch Netz noch die Oberfläche erreichen, das Programm nicht anhalten und muss sich abbrechen lassen. ADR 0004 gilt unverändert.

| Option | Bewertung |
|---|---|
| `node:vm`, `worker_threads`, `utilityProcess` | Node ist im selben Prozess erreichbar; `vm` ist nach eigener Dokumentation keine Sicherheitsgrenze |
| Web Worker im App-Fenster | gleiche Herkunft wie die App; Speicherbombe trifft das Fenster; CSP der App müsste gelockert werden |
| `iframe` mit `sandbox` im App-Fenster | Prozess nicht zugesichert, nicht gezielt abbrechbar, CSP der App betroffen |
| JavaScript-Interpreter als WebAssembly | gute Grenzen, aber neue Abhängigkeit, langsamer, CSP-Lockerung |
| **Verstecktes Fenster mit eigener Sitzung, Fremdcode darin im Web Worker** | eigener Prozess mit Chromium-Sandbox, einzeln abbrechbar, CSP der App unberührt |

## Entscheidung
Je laufendem Plugin ein `BrowserWindow` mit `show: false`, `focusable: false`, allen Einstellungen aus ADR 0004 und eigenem kleinem Preload, der nur Nachrichten weiterreicht.
- **Eigene Sitzung** im Arbeitsspeicher, je Start neu. Eigenes Schema `ecad-plugin:`, nur in dieser Sitzung bedient, liefert Startseite, Hülle und den Code des Plugins.
- **Netz dreifach gesperrt:** CSP (`default-src 'none'`, `connect-src 'none'`, nur Skripte aus `ecad-plugin:`), `webRequest` bricht alles andere ab, Proxy ins Leere. WebRTC gibt es im Worker nicht; im Fenster ist es zusätzlich auf Proxy beschränkt.
- **Der Fremdcode läuft nur im Worker**, nie auf der Startseite. Kein DOM, kein `window`, kein `ecad`, kein `eval`, kein WebAssembly.
- **Grenzen** (`PluginLimits`): Zeit, Stille, Zahl und Größe der Nachrichten, Speicher alle 100 ms über `app.getAppMetrics()`. Überschreitung oder „Abbrechen“ beendet den Prozess mit `forcefullyCrashRenderer`.
- **Nachrichten** laufen Sandbox → Main → App-Fenster. Main prüft Absender, Form, Größe, Rate und Recht; das Sandbox-Fenster ist für alle anderen Kanäle kein zulässiger Absender. Kein `MessagePort` am Main vorbei, damit diese Prüfung nicht umgangen wird.
- **Zustimmung** in einem nativen Dialog aus Main mit Name, Autor und Rechten im Klartext. Sie gilt für die Prüfsumme; geänderte Dateien starten nicht.

## Versuch (2026-12-23, Electron 45.8.2, Chromium 156, unsichtbare Fenster, eine Messung)
| Prüfung | Ergebnis |
|---|---|
| `window`, `document`, `ecad`, `require`, `process` im Worker | nicht vorhanden |
| fetch, XHR, WebSocket, EventSource, WebTransport, importScripts, `import()`, Datei-URL | gesperrt; der Testserver bekam nichts |
| dasselbe ohne CSP | ebenfalls gesperrt durch `webRequest` und Proxy |
| WebRTC im Fenster | Objekt vorhanden, kein UDP-Paket am Testempfänger |
| `eval`, `new Function`, WebAssembly | durch CSP gesperrt |
| Endlosschleife 3 s | App-Fenster ohne messbare Verzögerung (11 ms bei 10-ms-Takt) |
| Abbruch | Prozess sofort beendet, App läuft weiter |
| Speicherbombe ohne Wächter | über 3 GB in 0,6 bis 0,8 s |
| Speicherbombe mit Wächter 512 MB | beendet nach 0,1 bis 0,2 s bei höchstens 792 MB |
| Start, Leerlaufspeicher | 65 bis 76 ms, rund 75 MB |
| Nachricht hin und zurück (Sandbox ↔ Main) | Median 0,2 ms |

IndexedDB und das private Dateisystem des Browsers sind im Worker erreichbar, liegen aber nur im Speicher und verschwinden mit der Sitzung.

## Folgen
- Ein Plugin mit Leserecht sieht das ganze Projekt, kann es aber nicht versenden. Mit Schreibrecht kann es fachlich Unsinn eintragen; dagegen helfen Rückgängig, Regelprüfung und Revisionsvergleich.
- Der Wächter kann kurz über die Grenze laufen; auf Rechnern mit wenig Speicher kann es für einen Augenblick eng werden.
- Eine Lücke in Chromium selbst wäre eine Lücke hier. Electron aktuell zu halten gehört zur Auslieferung (M12).
- Im installierten Programm ist das Verhalten nicht geprüft (M12).
