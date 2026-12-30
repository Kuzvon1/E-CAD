# ADR 0092 – Drucken über ein eigenes Druckdokument

Status: angenommen (M15-Planung, 2026-12-30; Ausgabe in eine Datei durch Versuch belegt, Papier misst der Anwender)

## Kontext
Pläne lassen sich nur über den PDF-Umweg drucken. Verlangt sind wirkliche Größe, Format und Ausrichtung je Blatt, dieselben Zeichenbefehle wie im PDF und keine Lockerung von ADR 0004, 0068 und 0072.

| Weg | Bewertung |
|---|---|
| Eigenes PDF im PDF-Betrachter von Chromium drucken | braucht `plugins: true` und ein Fenster mit Erweiterung; Skalierung stellt der Betrachter ein |
| PDF an das Standardprogramm übergeben | Skalierung und Ergebnis liegen außerhalb des Programms |
| Seite der App mit `window.print()` | Druckregeln in der ganzen Oberfläche, ein Papierformat je Aufruf |
| **Unsichtbares Fenster mit HTML und SVG, ohne Skript** | Maße in mm stehen im Dokument, Sperren werden strenger statt lockerer |

`webContents.print` kennt ein Papierformat je Aufruf (`pageSize`, `landscape`, `margins`, `scaleFactor`) und kein `preferCSSPageSize`. `printToPDF` kennt es.

## Entscheidung
- **Druckdokument:** Der Worker baut aus den Display-Listen je Auftrag ein HTML mit einem SVG je Blatt (`BuildPrintDocument`, render). `@page` nennt das Papiermaß, Rand 0.
- **Fenster:** `show: false`, `focusable: false`, Einstellungen aus ADR 0004, zusätzlich **`javascript: false`** und kein Preload. Eigene Sitzung im Arbeitsspeicher; ihr `app:`-Schema liefert nur `/index.html`, `/font.ttf` und `/image/<hash>` des laufenden Auftrags. CSP `default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'`. Alles andere bricht `webRequest` ab. Kein zulässiger IPC-Absender. Die Sitzung der App bleibt unberührt.
- **Aufträge:** Blätter mit gleichem Papier in Folge bilden einen Auftrag (`PlanPrint`), höchstens 100 Blätter. Ein Auftrag = ein Aufruf von `print` mit `silent: true`, gewähltem Drucker, `pageSize` und `landscape`, `margins: none`, `scaleFactor: 100`.
- **Wirkliche Größe:** Papier = Format des Blatts. **An Papier anpassen:** gewähltes Papier, 5 mm Rand, nur verkleinern; der Faktor steckt im SVG und steht im Dialog. Chromium skaliert nie selbst.
- **Eigener Dialog** mit Vorschau, Blättern, Drucker, Papier, Kopien, Farbe, beidseitig. Welche Formate ein Drucker führt, meldet Electron nicht. Der Dialog sagt deshalb bei `Wirkliche Größe`, welches Papier eingelegt sein muss.
- **Druckdatei:** Ziel „Datei“ gibt dasselbe Dokument mit denselben Maßen über `printToPDF` aus. Sie ist zugleich der Prüfweg und die Ausweichmöglichkeit.
- **`Strg+P`** druckt Pläne; das Handbuchfenster hat kein Menü und druckt weiter das Kapitel.

## Prüfung auf 100 mm
Ein Test gibt einen Aufbauplan mit einer Fläche von 100 mm (und Maßlinie) in eine Druckdatei aus. `MeasurePrintFile` liest Seitengröße und Strecken samt aller Transformationen. Verlangt: 100 mm ± 0,1 mm in beiden Richtungen, Blattmaß ± 0,5 mm, eine Seite je Blatt. Kein Test ruft `print` auf: `PrintBackend` ist die einzige Stelle, ein Wächtertest sucht nach weiteren Aufrufen.

## Versuch (2026-12-30, Electron 45.8.2, Chromium 156, unsichtbar, nur in Dateien)
| Prüfung | Ergebnis |
|---|---|
| Strecke 100 mm auf A3 quer | 283,46 pt = 100,00 mm |
| A3 quer, A4 hoch, A1 quer, A3 hoch in einem Dokument | jede Seite im eigenen Format, Abweichung höchstens 0,2 mm |
| Festes Papier `A3` mit `landscape` (wie bei `print`) | 420,2 × 297,35 mm, Strecke 100,00 mm |
| `javascript: false`, CSP wie oben | Schrift eingebettet, Text bleibt Text |
| 500 Blätter mit je 800 Linien | laden 1,3 s, ausgeben 2,9 s |
| Dasselbe durchscheinende Bild auf zehn Blättern | einmal geladen, einmal in der Datei |

## Folgen
- Was zwischen Chromium und Papier geschieht (Treiber, Papierwahl, nicht bedruckbarer Rand), prüft kein Test. Deshalb misst der Anwender einmal mit dem Lineal (C1).
- Führt ein Drucker das Format nicht, verkleinert oder beschneidet der Treiber. Das steht im Dialog und im Handbuch.
- Der Selbsttest bekommt den Punkt `print`: eine Druckdatei mit einer Strecke, ohne Drucker.
- Große Projekte: höchstens 1 000 Blätter je Druck. Darüber nennt der Dialog das PDF.
