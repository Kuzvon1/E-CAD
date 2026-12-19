# Status

Stand: 2026-12-19 – M1 abgeschlossen (Reviewer-Freigabe nach Runde 2, `pnpm run ci` grün).

## Aktueller Meilenstein
M2 – Symbole und Betriebsmittel (Planung und Contracts fertig, `docs/plans/M2.md`; Grundsatzentscheidungen beim Anwender)

## Nächster Schritt
1. Anwender bestätigt die offenen Entscheidungen aus `docs/plans/M2.md` (Symbolformat, Kopie im Projekt, Lizenz der Symbolbibliothek, Anschlussraster, Datenmodell).
2. Welle 1 parallel starten: T1a (core-engine), T4 (standards-expert), T5a (symbol-librarian).

## Was M1 liefert
- `packages/core`: Geometrie in 1/100 mm (Integer, y nach unten), Dokumentmodell (Projekt, Struktur `=`/`+`, Seiten A4–A0 hoch/quer, Seitentypen, Layer, sieben Objektarten Linie/Polylinie/Rechteck/Kreis/Bogen/Text/Bemaßung), ChangeSets mit Validierung, Undo/Redo (Merge-Fenster 1 s, Limit 500), Commands, R-Baum, Seitenabfragen und Seitenbaum, Kennzeichen nach IEC 81346, Rahmenraster (gerade Feldteilung), Schriftfeldvorlagen mit Platzhalterfeldern.
- `packages/db`: Migration 2 (eine Tabelle je Entität, additiv, v1-Dateien öffnen verlustfrei), Dokument-Store mit Revisionsprüfung.
- `packages/render`: DOM-freie Display-Liste, SVG-Ausgabe für Golden-Tests, Canvas-2D-Backend mit Kamera, Overlay und Interaktions-LOD.
- `apps/desktop`: Editor mit Werkzeugleiste für alle sieben Objektarten, Zoom/Pan/Raster/Fang, Auswahl, Undo/Redo im Menü, Seitenbaum mit Struktur, Seitendialog, Layer-Fenster, Projekteigenschaften, Schriftfeldvorlagen Import/Export (`*.ecadframe.json`), Neu aus Vorlage, Schrift „ECAD Standard“ (Noto Sans, OFL), Flush-Handshake vor Speichern/Schließen/Beenden, Resync bei Revisionskonflikt.
- Tests: 566 Vitest-Tests (46 Dateien), 28 Playwright-E2E-Tests. Golden-Roundtrip: Zeichnen → Speichern → Laden ergibt pixelgleiches Bild (Toleranz 0) und identische Display-Liste.
- fps (10 000 Objekte, 1600×1000, 300 Frames Zoom/Pan, gemessen ohne GPU, also Software-Rasterung):
  - mit Interaktions-LOD (Abnahmewert): Median 27,8 ms (≈ 36 fps), p95 41,7 ms, mittlere Zeichenzeit 6,0 ms.
  - volle Darstellung ohne LOD (nur Messung): Median 76,4 ms (≈ 13 fps), p95 277,8 ms, mittlere Zeichenzeit 15,8 ms.

## Befehle
- `pnpm install`, danach einmalig `pnpm --filter @ecad/desktop exec install-electron` (lädt das Electron-Binary, braucht Netz).
- `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm e2e`.
- Gesamtprüfung: `pnpm run ci` (Alias `pnpm verify`). `pnpm ci` ist in pnpm 12 ein eingebauter Befehl (Clean Install) und führt unser Skript nicht aus.
- Golden neu erzeugen: render `ECAD_UPDATE_GOLDEN=1 pnpm test`, Desktop-Display-Liste `ECAD_UPDATE_GOLDEN=1 pnpm e2e`, Desktop-Bild `pnpm e2e -- --update-snapshots`.

## Entscheidungen
- SQLite über `node:sqlite` statt better-sqlite3: keine native Build-Toolchain unter Windows nötig (ADR 0002).
- App arbeitet auf einer Arbeitskopie, Speichern ersetzt die Datei atomar (ADR 0003).
- TypeScript auf 6.0 gepinnt, weil typescript-eslint 8.76 TypeScript < 6.1 verlangt (ADR 0001).
- Eigener schlanker Logger statt electron-log, damit alle Renderer-Logs durch die validierte IPC laufen (ADR 0005).
- Verwaiste Arbeitskopien bleiben 14 Tage erhalten (ADR 0003, Nachtrag).
- Begleitdateien (`-wal` usw.) werden beim Öffnen in einer Wegwerfkopie eingespielt statt abgelehnt.
- Electron 45.8.2 ist von der pnpm-Mindestalter-Regel ausgenommen (`pnpm-workspace.yaml`); Eintrag entfernen, sobald die Version alt genug ist.
- Zielplattform ist Windows (Anwender, 2026-12-18). Code bleibt plattformneutral, wo es nichts kostet.
- Lizenz des Projekts: **Apache-2.0** (Anwender, 2026-12-18), in allen package.json eingetragen. Neue Abhängigkeiten müssen Apache-2.0-kompatibel sein (kein GPL/AGPL im ausgelieferten Code).
- Renderer Canvas 2D mit DOM-freier Display-Liste statt WebGL, weil dieselbe Liste SVG-Golden-Tests und später PDF speist (ADR 0007).
- Koordinaten Integer in 1/100 mm, Winkel in 1/1000 Grad, Standardraster 4 mm (ADR 0008).
- Dokumentmodell lebt im Renderer, Main persistiert ChangeSets mit Revisionsprüfung (ADR 0013).
- Seitennummerierung je Struktur (Funktion + Ort), z. B. `=A1+S1/3`, weil das in der Elektrodokumentation üblich ist; per Projekteinstellung später erweiterbar.
- Schrift Noto Sans Regular (unhinted, SIL OFL 1.1), lokal gebündelt; unhinted, weil beim stufenlosen Zoom deutlich schneller (ADR 0007, Nachtrag). Lizenztext liegt im Build unter `licenses/NotoSans-OFL.txt` und in `NOTICE`.
- Interaktions-LOD im Renderer (ab 2000 Items: Strichlinien durchgezogen, Texte ab 200 Textbefehlen als Balken, halbe Pixeldichte; 150 ms nach der letzten Eingabe volles Bild), weil ohne GPU sonst keine 30 fps erreichbar sind (ADR 0007, Nachtrag). Vom Reviewer als Abnahme akzeptiert.
- Schriftfeldränder sind so begrenzt, dass auf A4 hoch mindestens 50 mm Innenmaß bleiben; der Renderer zeichnet bei ungültigem Rahmen nur die Blattkante statt abzustürzen.
- Kennzeichen müssen mit einem Buchstaben beginnen (bewusste Verschärfung gegenüber IEC 81346); Rahmenzonen werden aus der Zielfeldbreite berechnet (gerade Anzahl) statt exakt nach ISO 5457 Tabelle.

## Offene Fragen an den Anwender
(keine)

## Offene Punkte (nicht blockierend)
### Aus M1
- fps-Messung mit GPU auf Zielhardware (Windows-PC des Anwenders) nachreichen; bisher nur Software-Rasterung gemessen.
- M2-Review (render): `stroke()`-Bündelung greift bei gemischten Seiten kaum (≈ 8700 Aufrufe bei 10 000 Objekten); Bündeln ohne sichtbare Änderung der Z-Reihenfolge nötig. Würde die volle Darstellung deutlich beschleunigen.
- core: `applyChangeSet` vergleicht Vorher-Werte vor der Formprüfung; bei direkten db-Aufrufen ohne IPC-Validator gibt ein `null`-Eintrag INTERNAL statt INVALID_DOCUMENT_CHANGE. Über IPC nicht erreichbar.
- Grundsatz: Verschärfte Validierungen gelten auch beim Laden. Künftig nur mit Migration oder ladetoleranter Prüfung verschärfen (ADR 0010, Nachtrag).
- Messhook `globalThis.__ECAD_NO_LOD__` im EditorController (nur für die Messung der vollen Darstellung); unbedenklich, optional nur in Dev/E2E-Builds aktivieren.
- render `fields.ts` nutzt einen eigenen vorläufigen Feldauflöser; auf core `resolveTitleBlockField` umstellen.
- Text auf Gerätepixelgröße mit quantisierten Schriftgrößen rendern (Rasterkosten beim Zoom).
- Kontextmenüs fehlen; Leertaste ist Pan (nicht Drehen, Drehen kommt mit M2).
- Strg+Z/Y per echtem Tastendruck ist in E2E nicht prüfbar (CDP löst keine Menü-Accelerators aus); von Hand prüfen.
- Ortsknoten ohne Seiten erscheinen nicht im Seitenbaum (`PageTreeOptions` erweitern).
- Rahmen: Zentriermarken nach ISO 5457 fehlen; Seitenkennung ohne Dokumentart nach IEC 61355.
- Standard-Schriftfeld optisch verbessern (Vorschläge aus T1b).
### Contracts (für den architect) – mit M2-Planung erledigt (2026-12-19)
- ✓ Text-DrawCommand dokumentiert (Anker auf der Grundlinie, `vAlign='baseline'`) in `render.ts`.
- ✓ `minSegment`: Kommentar in `document.ts` korrigiert (keine Mindestlänge im Dokument, Bildschirm ≥ 1 Gerätepixel).
- ✓ `setLayers`: Semantik dokumentiert (Wieder-Einblenden erfordert neue Display-Liste) in `render.ts`.
- ✓ `UndoStack.discardTop` im Contract; Reset-Semantik `PageQueries.update` (`delta = null`) dokumentiert. `TextLayoutResult` bleibt intern in core (kein Paket außer render braucht ihn, render nutzt core `layoutText`).
- ✓ ErrorCodes `STALE_COMPANION_FILE`, `UNEXPECTED_SCHEMA_OBJECT` (und `INVALID_SYMBOL_LIBRARY`) ergänzt inkl. de/en; Umstellung in db ist Teil von T1a.
### Aus M0
- H3-3 (db): Absturzfenster zwischen Beiseiteschaffen der Begleitdateien und Rename – als bekannte Grenze akzeptiert.
- Migrations-Backup sichert nur die Hauptdatei, nicht ein daneben liegendes `-wal`.
- Erkennung externer Änderungen über mtime/Größe ist auf FAT/SMB unscharf.
- Kopie von Hauptdatei und Begleitdateien beim Öffnen ist nicht atomar.
- Renderer läuft über `file://`; eigenes `app://`-Protokoll spätestens M12.
- `frame-ancestors` aus ADR 0004 ist als Meta-CSP wirkungslos; ADR korrigieren.
- `unhandledRejection` wird nur protokolliert (bewusst).
- Im Dev-Modus erscheint „app starting“ teils doppelt (electron-vite-Neustart).
- Wiederherstellung abgestürzter Sitzungen aus Arbeitskopien: spätestens M12.

## Bekannte Mängel
- Volle Darstellung großer Seiten (10 000 Objekte) ohne GPU nur ≈ 13 fps; während Zoom/Pan greift das Interaktions-LOD.
