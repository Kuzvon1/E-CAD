# ADR 0077 – Umbruch in Berichtszellen

Status: angenommen (M12-Planung, 2026-12-28; ändert ADR 0032 „nie umbrechen“)

## Kontext
`fitTextWidth` staucht jeden zu langen Text auf die Spaltenbreite. Eine Stücklistenzeile mit hundert Betriebsmitteln wird dadurch unlesbar.

## Entscheidung
- Bis zu einem Stauchfaktor von 0,75 bleibt alles wie bisher. Erst darunter wird umgebrochen, nach `, ` und `; `, sonst am Leerzeichen, notfalls hart.
- Die Zeile wird so hoch wie ihre höchste Zelle; die übrigen Zellen stehen oben. Mengen und Preise stehen nur einmal.
- Passt eine Zeile nicht mehr auf die Seite, läuft sie auf der nächsten weiter, mit der Kennzeichnung aus `split.ts`. Eine Zeile, die auf eine leere Seite passt, wird nicht geteilt.
- Gilt für alle Tabellenberichte, in Ansicht und PDF. CSV und XLSX ändern sich nicht.

## Folgen
- Berichte ohne stark gestauchte Texte bleiben bytegleich.
- Betroffene Berichte bekommen mehr Blätter, auch in freigegebenen Projekten, weil Berichtsseiten immer berechnet werden. „Blatt x von y“ folgt.
