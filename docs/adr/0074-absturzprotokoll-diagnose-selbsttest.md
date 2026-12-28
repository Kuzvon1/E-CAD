# ADR 0074 – Absturzprotokoll, Diagnosepaket und Selbsttest, alles lokal

Status: angenommen (M12-Planung, 2026-12-28)

## Kontext
Abstürze sollen nachvollziehbar sein, ohne dass etwas das Haus verlässt. Absturzabbilder (Minidumps) enthalten Speicherinhalte und damit womöglich Projektdaten. Das heutige Protokoll enthält Dateipfade.

## Entscheidung
- `crashReporter.start({ uploadToServer: false })` vor `ready`. Abbilder bleiben im Benutzerordner, höchstens fünf.
- Menü Hilfe: „Protokollordner öffnen“ und „Diagnosepaket speichern …“.
- **Das Diagnosepaket ist eine JSON-Datei nach Positivliste** (`DiagnosticsReport`): Versionen, Bildschirme, Grafikstatus, Zahl von Seiten und Objekten, gekürzte Protokollzeilen, Zeit und Größe von Abbildern. Pfade, Namen, Texte und die Abbilder selbst kommen nicht hinein. Vor dem Speichern zeigt das Programm den ganzen Inhalt.
- **Selbsttest** `--self-test=<Datei>`: startet unsichtbar mit eigenem temporärem Benutzerordner, prüft die Punkte aus `SelfTestChecks` und schreibt das Ergebnis. Er ist der einzige Weg, die Auslieferung mit gesperrten Fuses automatisch zu prüfen, und dient dem Anwender auf dem zweiten PC. Er nimmt außer dem Ziel der Ergebnisdatei keine Angaben an und öffnet keine Projekte.

## Folgen
- Wer einen Fehler meldet, entscheidet selbst, ob er das Paket weitergibt.
- Für einen Absturz in Chromium genügt das Paket nicht; dafür müsste der Anwender ein Abbild bewusst von Hand weitergeben.
