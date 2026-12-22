# ADR 0048 – Kollisions- und Platzprüfung

Status: angenommen (M8-Planung, 2026-12-22)

## Kontext
Gefordert sind Kollision, Platz und Mindestabstände je Gerät. Verbindliche Abstände stehen in den Unterlagen des Geräteherstellers; DIN EN 61439 verlangt sinngemäß, dass diese Vorgaben eingehalten werden. Das Programm kennt sie nicht.

## Entscheidung
- `computeCabinetLayout` berechnet Lagen, Schienenbelegung und Befunde. Dialog, Vorschau beim Ziehen (`checkCabinetPlacement`) und Regelprüfung (`cabinet.*`) nutzen dieselbe Rechnung.
- Geprüft werden achsparallele Rechtecke. Berühren ist erlaubt, eine einstellbare Toleranz (Standard 0,1 mm) fängt Rundung ab.
- **Mindestabstand:** je Platzierung einstellbar, sonst Projektstandard. Standard 10 mm oben und unten, seitlich 0. Das ist eine runde Annahme für den Verdrahtungsraum, kein Normwert. Es gilt der größere der beiden Abstände, nicht die Summe.
- **Platz:** je Schiene belegte Länge, freie Länge und größte Lücke. „Nächster freier Platz“ nutzt die erste passende Lücke.
- Kanäle dürfen sich berühren; Überdecken ist nur eine Warnung, weil gekreuzte Kanäle oft so gezeichnet und vor Ort zugeschnitten werden.
- Befunde sperren nichts. Je Teil höchstens 20 Partner je Code, damit viele gestapelte Teile die Liste nicht quadratisch wachsen lassen (Review M7 N5).

## Folgen
- Ein Abstand am Artikel (einmal je Gerätetyp) fehlt. Er würde das Format des Artikelstamms ändern und ist als additive Ergänzung vorgesehen. Bis dahin lassen sich mehrere Bauteile gemeinsam einstellen.
- Wärme wird nicht bewertet, weil dem Artikel die Verlustleistung fehlt.

## Nachtrag 2026-12-22 (Review M8 W1)
- Die Grenze von 20 Partnern verwirft ein Paar nur, wenn **beide** Teile sie erreicht haben. Jedes betroffene Teil behält so mindestens einen Befund; ein einzelnes Teil kann dadurch mehr als 20 Befunde tragen, die Liste bleibt linear (höchstens 20 × Zahl der Teile).
- In der Vorschau zählt nur das bewegte Teil.
