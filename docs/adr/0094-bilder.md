# ADR 0094 – Bilder: Ablage nach Inhalt, eigener Leser

Status: angenommen (M15-Planung, 2026-12-30)

## Kontext
Logo und Bilder sollen in Vorlagen und auf Seiten stehen, im Projekt und im PDF nur einmal. Fremde Bilddateien sind nicht vertrauenswürdig und tragen Metadaten (Ort, Gerät, Name).

| Ablage | Bewertung |
|---|---|
| Base64 im Objekt | jede Kopie doppelt, Undo und jeder Revisionsstand tragen die Daten mit |
| Eigene Entität mit Daten | einmal im Dokument, aber einmal je Revisionsstand; alle Bilder beim Öffnen im Renderer |
| **Verweis im Objekt, Daten in eigener Tabelle nach Prüfsumme** | einmal je Inhalt; Dokument, Undo und Stände bleiben klein |

## Entscheidung: Ablage
- Objekt und Vorlage tragen `ImageRef` (SHA-256, Format, Bildpunkte). Die Daten stehen in `image_blob` und ändern sich nie. **Keine neue Entitätsart.**
- Main legt die Daten ab, **bevor** der Befehl darauf verweist. `applyChanges` lehnt Verweise ohne Daten ab.
- **Aufbewahrung**

| Fall | Verhalten |
|---|---|
| Löschen, Undo, Redo | nur der Verweis ändert sich, Daten bleiben |
| Öffnen | entfernt Daten, die weder das Dokument noch ein abgelegter Stand nennt. Nur hier ist der Undo-Verlauf sicher leer |
| Revisionsstand | nennt nur Verweise; `revision_state_image` hält fest, welche Bilder er braucht |
| Speichern, Wiederherstellung | Arbeitskopie enthält alles |
| Neu aus Vorlage | Bilder kommen mit; aufgeräumt wird, nachdem Revisionen und Stände entfernt sind |
| JSON-Ordner | `images/<hash>.png` oder `.jpg` als eigene Dateien, nur benutzte |
| Makro, Vorlagendatei | Base64 in der Datei, zusammen höchstens 8 MB |
| Zwischenablage | im Speicher mit Daten; vor dem Einfügen `image:adopt` |
| Daten fehlen beim Laden | Warnung, Rahmen mit Kreuz an der Stelle, Verweis bleibt |

- Folge: Ein gelöschtes Bild steht bis zum nächsten Öffnen und Speichern noch in der Datei. Das Handbuch sagt es.

## Entscheidung: Leser
Eigener Leser in io, nur im Worker (`ReadImage`), keine neue Abhängigkeit. Er setzt die Datei aus geprüften Teilen neu zusammen, ohne neu zu rechnen; die Qualität bleibt.
- **PNG:** Prüfsummen, Reihenfolge, Maße. Die Länge der entpackten Daten folgt aus dem Kopf und ist die Obergrenze beim Entpacken, mehr oder weniger ist ein Fehler. Animationen verlieren ihre weiteren Bilder.
- **JPEG:** 8 Bit, ein oder drei Kanäle, auch progressiv mit höchstens 64 Durchgängen. **CMYK wird abgelehnt** mit dem Rat, als RGB zu speichern: Ohne Farbprofil sähe es auf Bildschirm und Papier verschieden aus.
- **Metadaten** entfallen alle, auch Farbprofile. Die EXIF-Drehung wird vorher gelesen und als Anfangslage (`quarterTurns`, `mirrored`) übergeben.
- **Entschlüsselt** wird JPEG erst in Chromium, im abgeschotteten Renderer. Vor dem Platzieren muss das dort gelingen und die Maße müssen stimmen, sonst `imageCorrupt`.
- **SVG** wird nie angenommen, auch nicht unter anderer Endung; entscheidend ist der Inhalt.
- Grenzen: `ImageLimits` (20 MB Quelle, 10 MB bereinigt, 25 Megapixel, je Projekt 100 MB und 500 Bilder).

## Entscheidung: Ausgabe
| Ziel | Weg |
|---|---|
| Bildschirm | `createImageBitmap` aus den Bytes. Dafür wird nichts geladen, die CSP bleibt. Längste Kante höchstens 2 048 Punkte, Zwischenspeicher 128 MB, am längsten unbenutzte zuerst. Bis zum Eintreffen ein grauer Platz |
| PNG-Export | volle Auflösung |
| PDF | je Bild ein Objekt. JPEG unverändert. PNG ohne Transparenz und Verschachtelung mit 8 Bit oder weniger unverändert, sonst entpackt mit eigener Maske (`/SMask`) |
| SVG-Export | eingebettet als `data:` |
| Druck | über `image/<hash>` im Druckdokument (ADR 0092) |
| DXF | entfällt, die Zahl steht in der Fertigmeldung |

- Kein Ziehen in halber Auflösung nötig: Ein Bild ist ein Zeichenbefehl und nimmt an den Kacheln aus ADR 0075 teil.
- Das Bild drehen und spiegeln geht mit den vorhandenen Befehlen in Vierteldrehungen.

## Folgen
- Farben können ohne Farbprofil leicht abweichen; Logos aus Bildschirmfarben sind nicht betroffen.
- Dasselbe Motiv aus zwei verschiedenen Dateien liegt zweimal vor.
- Exporte halten die Bilder ab `begin` fest; spätere Änderungen oder das Schließen des Projekts wirken nicht darauf.
