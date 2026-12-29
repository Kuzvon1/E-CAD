# ADR 0027 – Kontaktspiegel

Status: angenommen (M4-Planung, 2026-12-20)

## Kontext
Unter der Spule eines Schützes oder Relais zeigt man in der Praxis, welche Kontakte das Gerät hat und wo sie stehen (Kontaktspiegel bzw. Kontaktabbild). Üblich ist eine kleine Tabelle mit einer Spalte für Schließer und einer für Öffner; je Zeile die Anschlussbezeichnungen und der Ort (`13 14 /5.3`). Hauptkontakte stehen getrennt von Hilfskontakten. Die Darstellung ist Projektkonvention, keine strenge Normvorgabe; wir gestalten sie selbst. Datengrundlage: ADR 0026 (Pole mit Kontaktart und Strompfad Haupt/Hilfs).

## Entscheidung
- **Modi** (`ProjectSettings.crossReferences.contactMirror`): `table` (Standard), `list` (nur Zieltexte wie an anderen Symbolen), `off`. Je Instanz ausblendbar über `textPlacements.contactMirror.visible = false`.
- **Inhalt** (`ContactMirror`): zwei Spalten, links Schließer (NO), rechts Öffner (NC). Oben der Block Hauptkontakte (`circuit: 'main'`), darunter durch eine waagerechte Linie getrennt die Hilfskontakte. Wechsler erscheinen in beiden Spalten (Schließerteil links, Öffnerteil rechts, gleiches Ziel). Je Eintrag: zwei Anschlussbezeichnungen (abschaltbar, `contactMirrorConnectionNames`) und Pfadreferenz. Nebendarstellungen ohne Kontaktart (z. B. Leuchte eines Leuchtdrucktasters) stehen nicht im Spiegel, sondern als Zieltext neben dem Hauptsymbol.
- **Lage**: Mittellinie des Spiegels auf der senkrechten Achse durch den Einfügepunkt des Hauptsymbols, Oberkante `mirrorGap` (4 mm) unter der Symbolgrafik. Die Leitung unter der Spule läuft dadurch auf der Mittellinie des Spiegels (klassisches Bild „Kreuz unter der Spule“). Verschiebbar je Instanz über `textPlacements.contactMirror.offset`. Bei gedrehten Hauptsymbolen bleibt der Spiegel aufrecht und steht unter dem Hüllkörper.
- **Maße** in `CrossReferenceLayoutConstants` (Texthöhe 2 mm, Zeilenabstand 3 mm, Spaltenbreite 14 mm, Linie 0,18 mm); Feinschliff durch den standards-expert innerhalb dieser Größenordnung, danach eingefroren über Golden-Tests.
- **Kopfzeile**: kleine Schaltzeichen für Schließer/Öffner sind nicht Teil von M4 (reine Spaltenposition genügt, Kopf später additiv als Option).
- **Leerer Spiegel** (Hauptsymbol ohne Kontakte): nichts zeichnen.

## Folgen
- Der Spiegel ist vollständig abgeleitet und ändert sich live mit jedem Kontakt.
- Mit Artikeldaten (M6) kann der Spiegel später auch nicht gezeichnete, verfügbare Kontakte als „frei“ zeigen (additiver Modus).
- Eine Platzierung „am Fuß des Pfads“ (feste Höhe über dem Schriftfeld) ist als weiterer Wert der Einstellung später möglich.

Hinweis (M14): Freie Kontakte aus den Artikeldaten sind mit ADR 0091 geplant, Projekteinstellung, ab Werk aus.
