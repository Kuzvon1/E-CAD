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

## Nachtrag M11 T3 (2026-12-23): Speicher im Hauptprozess

IndexedDB, das private Dateisystem und `Blob` legen ihre Daten nicht im Sandbox-Prozess, sondern im Hauptprozess ab. Der Wächter je Sandbox sieht sie nicht (im Versuch 1,5 GB über `Blob`). Eine Quota über das DevTools-Protokoll wirkte nicht, eine `sandbox`-CSP sperrt `Blob` nicht.

- Main misst zusätzlich den Speicher aller Prozesse außer den Fenstern. Wächst er seit dem Start der ersten Sandbox um mehr als 512 MB, enden alle Sandboxen mit `memory` (gemessen: Spitze +524 bis +564 MB).
- Folge: Braucht der Hauptprozess selbst viel Speicher, etwa bei einem großen Export, kann eine laufende Sandbox zu Unrecht enden. Das Projekt ist davon nicht betroffen, der Anwender startet den Befehl neu.

## Nachtrag 2 (Review M11, 2026-12-28)

**Main darf nicht beschäftigt werden (K1).** Ein Plugin ohne Rechte hielt das Programm mit großen gültigen Nachrichten an (ein kleiner Aufruf dauerte bis über 30 s). Jetzt gilt in Main, vor dem Parsen:
- Rechte, Zustand und Änderungsgrenze werden am festen Kopf der Anfrage entschieden. Nur `document.edit`, `ui.showTable` und `ui.askForm` dürfen mehr als 64 KB haben.
- Die Gestalt wird am Text geprüft: Tiefe 32, 100 000 Behälter, 1,2 Mio. Werte, 300 000 Felder, 200 je Objekt, 1 000 verschiedene Feldnamen. 20 000 Operationen und eine Tabelle mit 20 000 Zeilen bleiben darunter.
- Je Instanz ein Vorrat an Bytes (24 MB, nachgefüllt 4 MB/s) und an Rechenzeit in Main (300 ms, nachgefüllt 100 ms/s), höchstens 100 abgelehnte Anfragen. Überschreitung → `protocol`.
- Gemessen mit den Angriffen als E2E: ein kleiner Aufruf App-Fenster → Main höchstens 64 ms, Ende der Sandbox nach 0,1 bis 0,4 s; bei den erlaubten großen Aufrufen höchstens 213 ms.

**Zeitgrenzen (W3).** Der Leerlauf zählt ab dem Ende des letzten Befehls. Eine offene Meldung hält die Zeitgrenzen höchstens 30 Minuten je Lauf an und nur, solange die Sandbox nicht rechnet (10 s Prozessorzeit).

**Grafik und Geräte (W4).** `webgl: false` und die Blink-Schalter wirken im Web Worker nicht (im Versuch geprüft); `disable-gpu` träfe die Zeichenfläche der App. Deshalb:
- WebGPU ist für das ganze Programm abgeschaltet (`disable-features=WebGPUService`); die App nutzt es nicht.
- Die CSP des Workers verbietet weitere Worker. Die Hülle entfernt vor dem Fremdcode `OffscreenCanvas`, `createImageBitmap`, WebCodecs sowie `navigator.gpu`, `usb`, `serial` und `hid`. Ohne weiteren Worker gibt es keinen Ort, an dem sie wieder da wären.
- Das ist für WebGL eine Sperre durch von Main gelieferten Code plus CSP, keine Sperre im Grafikprozess. Geräteberechtigungen lehnt die Sitzung ab.

**Übrige Schnittstellen im Worker, bewertet:** `SharedArrayBuffer`, `SharedWorker`, `RTCPeerConnection` gibt es dort nicht. Netz-APIs sind gesperrt (Prüfliste), Benachrichtigungen ohne Erlaubnis, `BroadcastChannel` reicht nicht über die eigene Sitzung hinaus. IndexedDB, privates Dateisystem und `Blob` bleiben, begrenzt durch den Speicherwächter.

## Nachtrag Review M11 W5 (2026-12-28): Antworten

Eine Anfrage ist rund 100 Byte groß, ihre Antwort kann 32 MB haben. Die Vorräte für Nachrichten aus der Sandbox sahen das nicht: Ein Skript mit Leserecht hielt das App-Fenster sekundenlang an, „Abbrechen“ wirkte erst nach 34 s.

- **App-Fenster** (`renderer/plugins/responseBudget.ts`): Alle Anfragen außer `ui.*` laufen über alle Instanzen nacheinander. Nach jeder bekommt das Fenster mindestens so viel Zeit, wie sie gedauert hat. Ein Vorrat an Bytes (64 MB, 8 MB je Sekunde) und Rechenzeit (1,5 s, 250 ms je Sekunde) wird VOR dem Berechnen geprüft. Ist er leer, wartet die Anfrage; abgelehnt wird nichts. „Abbrechen“ verwirft Wartende sofort.
- **Main** (`sandboxManager.ts`): zweite, großzügigere Schranke (96 MB, 12 MB je Sekunde). Ist sie leer, wird die Antwort später zugestellt.
- Gemessen (22 500 Texte zu 700 Zeichen, 30 Abfragen zugleich in Schleife): Reaktion des App-Fensters vorher 3,6 s, nachher höchstens 90 ms; „Abbrechen“ vorher 28 s, nachher 45 ms. Vier erlaubte Abfragen über je 20 000 Datensätze nacheinander: vorher 0,7 s, nachher 1,0 s. Wächter: `e2e/perf-plugin-flood.e2e.ts`.
