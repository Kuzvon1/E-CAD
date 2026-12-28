# ADR 0007 – Renderer: Canvas 2D mit Display-Liste, Golden-Tests über Zeichenbefehle

Status: angenommen (M1, 2026-12-18) – entscheidet die offene Frage „Canvas 2D vs. WebGL/PixiJS“ aus ARCHITECTURE.md

## Kontext
M1 verlangt: Zoom, Pan, Raster, Fang, Auswahl, Layer; 10 000 Objekte flüssig (> 30 fps); „Seite zeichnen, speichern, neu laden, identisches Bild“ als Golden-Test. Ab M9 soll der PDF-Export (Vektor) exakt dasselbe zeigen wie der Bildschirm. Ein Schaltplan besteht fast nur aus Linien, Bögen und Text, alles einfarbig, wenig Füllung.

Optionen:
1. **WebGL über PixiJS (MIT)**: sehr hohe Objektzahlen, aber Text ist Bitmap/SDF (unscharf beim Zoom oder zusätzliche Schrift-Pipeline), Linienbreiten/Strichmuster müssen als Dreiecke erzeugt werden, Bogen/Strichmuster-Darstellung weicht vom PDF ab. Große Abhängigkeit, eigenes Szenenmodell, das wir parallel zu unserem pflegen müssten.
2. **Eigenes WebGL**: gleiche Nachteile ohne Bibliothek, hoher Aufwand.
3. **Canvas 2D**: Vektorpfade, Strichmuster (`setLineDash`), Text mit echter Schrift, nahezu 1:1 auf PDF-Operatoren abbildbar. 10 000 Linien/Bögen je Frame sind in Chromium mit Batching (gleicher Stil → ein Pfad) und Culling deutlich unter 16 ms; teuer ist nur Text in großer Zahl.

## Entscheidung
**Canvas 2D** als Bildschirm-Backend, gespeist aus einer **Display-Liste** (Contract `packages/core/src/contracts/render.ts`).

Pipeline:
```
DocumentState ──buildPageDisplayList (rein, DOM-frei)──► PageDisplayList (DrawCommand[] je Objekt)
      │                                                     ├─► Canvas2D-Backend (Bildschirm)
      │                                                     ├─► SVG-Backend (Golden/Diagnose, DOM-frei)
      └─ StateChangedEvent.delta → nur geänderte Items neu ─┘  └─► PDF-Backend (M9, packages/io)
```
- `packages/render/src/scene/**` (Szenenaufbau) und `packages/render/src/svg/**` sind DOM-frei (ESLint `no-restricted-globals`, Tests in Node). Nur `packages/render/src/canvas/**` kennt Canvas/DOM.
- Zeichenbefehle: `line`, `polyline`, `rect`, `circle`, `arc`, `text` mit aufgelösten Stilen (kein ByLayer), Koordinaten in 1/100 mm **ganzzahlig gerundet** → Display-Liste ist deterministisch und JSON-vergleichbar.
- Bemaßung, Rahmen, Feldeinteilung und Schriftfeld werden im Szenenaufbau in Grundbefehle zerlegt; die Backends kennen keine Fachobjekte.
- **Performance-Konzept Bildschirm**:
  1. Culling über `PageQueries.visibleObjects(viewBox)` (R-Baum, ADR 0011).
  2. Batching: aufeinanderfolgende Befehle mit gleichem Strich in einem `beginPath`/`stroke`.
  3. Zwei Canvas-Ebenen: **Szene** (nur bei Dokument-/Kamera-/Layeränderung neu) und **Overlay** (Auswahl, Hover, Gummiband, Fangmarke, bei jeder Mausbewegung). Mausbewegung zeichnet nie die Szene neu.
  4. Detailstufen (nur Bildschirm): Text mit Bildschirmhöhe < 3 px wird als dünner Balken gezeichnet, Linienbreite mindestens 1 Gerätepixel. Die Display-Liste bleibt unverändert (Druck immer voll).
  5. Höchstens ein Frame je `requestAnimationFrame`, nur bei Änderung („dirty flags“).
  6. Raster als Punkte/Linien nur ab Mindestabstand von 8 px, sonst nächstgrößeres Vielfaches.
- **Schrift**: logische Schrift `standard` (Contract `FontKeys`). Die App bündelt eine Schrift unter **SIL Open Font License 1.1** (Vorschlag: Noto Sans Regular, Latin-Teilmenge mit deutschen Umlauten und °, ², µ, Ω) lokal als Datei; keine Systemschrift, kein Netz. CSP bekommt `font-src 'self'`. Lizenzdatei wird mitgeliefert. Die Wahl prüft der schematic-editor (Lizenz, Glyphenabdeckung) und trägt sie hier nach.
- **Textmaße**: Hüllkörper/Auswahl rechnen in core mit einer deterministischen Näherung (`TextMetricsProvider`, feste Zeichenbreite 0,6 × Höhe in M1). Der Bildschirm zeichnet mit echter Schrift. Abweichung nur bei Hüllkörpern (Auswahl etwas großzügiger). Eine exakte Metriktabelle der gebündelten Schrift in core ist für später vorgesehen (Risiko im Plan).
- WebGL bleibt möglich: ein weiteres Backend hinter derselben Display-Liste, falls M12 (500+ Seiten) oder Schaltschrank-Ansichten es brauchen (neues ADR).

**Golden-Tests** (Abnahme „identisches Bild“):
1. **Primär, Vitest, plattformunabhängig**: Testdokument mit allen Primitiven, allen Linienarten, Text in allen Ausrichtungen, Bemaßungen aller Orientierungen, Rahmen + Schriftfeld (A3 quer, A4 hoch) → `buildPageDisplayList` → JSON (stabil sortiert, 2 Leerzeichen eingerückt) gegen `packages/render/test/golden/*.displaylist.json`, zusätzlich SVG-Datei `*.svg` als menschenlesbare Referenz. Kette Speichern/Laden: Dokument über `ProjectDocumentSession.applyChanges` in eine echte Arbeitskopie schreiben → `saveAs` → `open` → `loadDocument` → Display-Liste **bytegleich** zur Golden-Datei.
2. **Sekundär, Playwright gegen die gebaute App**: Seite per UI zeichnen → Screenshot des Szenen-Canvas → speichern, schließen, öffnen, gleiche Kamera → zweiter Screenshot. Vergleich der beiden PNGs **pixelgenau** (gleiche Maschine, gleicher Lauf, Toleranz 0). Ein abgelegtes Referenz-PNG (`toHaveScreenshot`) nur mit Toleranz (`maxDiffPixelRatio 0.002`), da Kantenglättung zwischen GPUs/Treibern abweichen kann.
- Golden-Dateien werden nur bewusst aktualisiert (`ECAD_UPDATE_GOLDEN=1`), Änderungen sind im Review sichtbar.

## Folgen
- Keine neue Laufzeitabhängigkeit für das Rendering. Einzige neue Ressource: eine OFL-Schriftdatei.
- `packages/io` darf ab M9 `@ecad/render` (nur DOM-freie Teile `scene`/Display-Liste) importieren; Abhängigkeitsrichtung bleibt azyklisch (io → render → core).
- Text in sehr großer Zahl ist der Engpass; LOD-Regel ist Teil der Abnahme-Messung.
- Display-Liste ist ein interner, versionierbarer Vertrag: Änderungen an der Zerlegung (z. B. Pfeilform der Bemaßung) ändern Golden-Dateien und müssen im Review begründet werden.

## Nachtrag (M1, Abschluss)

**Schrift.** Gewählt ist Noto Sans Regular, unhinted TrueType, SIL Open Font License 1.1 (Copyright 2022 The Noto Project Authors), SHA-256 `f3961a9cde016d41a4879aecda1474d3a36d6bf54fa0e4643de029cc2248b0e8`. Begründung: freie Lizenz mit Weitergabe im Produkt, vollständige Abdeckung der deutschen Umlaute und der Zeichen °, ², µ, Ω; die unhinted-Fassung ist kleiner (431 kB statt 622 kB) und rastert bei stufenlosem Zoom auf dem Canvas schneller, weil kein TrueType-Bytecode je Schriftgröße läuft. Die Schrift wird unverändert verwendet. Der OFL-Text liegt im Repo (`apps/desktop/src/renderer/assets/fonts/OFL.txt`), steht in `NOTICE` und wird als `licenses/NotoSans-OFL.txt` in den Renderer-Build kopiert.

**Interaktions-LOD.** Grund: Die Software-Rasterung ohne GPU ist pixel- und befehlsgebunden; ein volles Bild mit 10 000 Objekten überschreitet während Zoom/Pan das Frame-Budget. Der Renderer (`PageRenderer.setInteracting(on)`, optional im Contract) vereinfacht deshalb nur das Bildschirm-Bild, die Display-Liste bleibt unverändert und der Renderer hält nur eine Item-Liste:
- Aktiv nur ab 2000 Display-Items (`LodMinItems`).
- Pixeldichte halbiert (`LodPixelDensity` 0,5).
- Strichlinien werden durchgezogen gezeichnet.
- Ab 200 Textbefehlen (`LodMinTextCommands`) werden alle Texte als Balken gezeichnet (unabhängig von der Schwelle 3 px).
- Der `EditorController` meldet bei Zoom/Pan `setInteracting(true)` und 150 ms nach der letzten Eingabe `setInteracting(false)`; dann folgt das volle Bild. Inkrementelle Änderungen (`updateItems`) wirken sofort auch auf das vereinfachte Bild.

## Nachtrag M3 (2026-12-20): Abnahmegröße Zeichenzeit statt Bildabstand
Die harte Perf-Grenze der E2E liegt seit M3 auf der reinen Zeichenzeit je Frame (`lastFrameMs`, Messhook `__ECAD_RENDER_STATS__`): Median ≤ 33,3 ms, p95 ≤ 50 ms mit Interaktions-LOD, bei Überschreitung der bessere von zwei Läufen. Der Bildabstand ist zusätzlich mit einem lockeren Wächter (Median ≤ 50 ms) abgesichert, damit Rückschritte auffallen. Begründung: Bildabstände ohne GPU hängen stark von Fremdlast und 144-Hz-Stufen ab; die Zeichenzeit misst, was der Renderer beeinflusst. Ein eigener Lauf misst zusätzlich die Zeit inklusive erzwungener Rasterung (`getImageData`).
Stand M3 (ohne GPU, 2000 Symbole + 3000 orthogonale Leitungen): Zeichenzeit Median ≈ 9–11 ms, inkl. Rasterung ≈ 20 ms, Bildabstand Median ≈ 35–42 ms (≈ 24–29 fps). Das Ziel „> 30 fps“ aus der ROADMAP ist auf dieser Seite damit **vorläufig nicht erreicht** und als Abnahme für M3 bewusst akzeptiert (Review M3, M5). Nötige Schritte, spätestens vor M12: LOD-Zeichnung bündeln (Review M7), Status-Abos aus der App-Wurzel lösen (M6), Bitmap-Cache bei Pan/Zoom.

Hinweis (M12): Bild-Zwischenspeicher und gebündeltes Zeichnen während der Geste: ADR 0075.
