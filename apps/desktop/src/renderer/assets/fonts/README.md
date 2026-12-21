# Mitgelieferte Schrift

`NotoSans-Regular.ttf` ist die Schrift „ECAD Standard“ (logische Schrift `standard`, ADR 0007) für die Darstellung am Bildschirm.

- Familie: Noto Sans Regular (unhinted TrueType)
- Herkunft: <https://github.com/notofonts/notofonts.github.io> (`fonts/NotoSans/unhinted/ttf/NotoSans-Regular.ttf`)
- Lizenz: SIL Open Font License 1.1, Text in `OFL.txt` (Copyright 2022 The Noto Project Authors)
- SHA-256: `f3961a9cde016d41a4879aecda1474d3a36d6bf54fa0e4643de029cc2248b0e8`
- Einbindung: `@font-face` in `src/renderer/styles.css`, lokal gebündelt, keine Netzwerkzugriffe zur Laufzeit.

Die Schrift wird unverändert verwendet; Umbenennung oder Änderung würde nach der OFL einen anderen Namen erfordern.

Die unhinted-Fassung ist kleiner (431 kB statt 622 kB) und rastert bei beliebigen, stufenlosen Zoomfaktoren auf dem Canvas deutlich schneller als die hinted-Fassung (keine TrueType-Bytecode-Ausführung je Schriftgröße).

Im PDF-Export (`packages/io`, ADR 0033) wird von derselben Datei nur eine Teilmenge der tatsächlich verwendeten Zeichen eingebettet (mit ToUnicode-Tabelle, damit Text kopier- und durchsuchbar bleibt). Die OFL erlaubt die Einbettung in Dokumente; die Teilmenge gilt nicht als geänderte Schrift im Sinne der Lizenz, der Schriftname im PDF trägt das übliche Teilmengen-Präfix.
