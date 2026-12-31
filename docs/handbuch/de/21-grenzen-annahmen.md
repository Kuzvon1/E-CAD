---
menu:
features:
---
# Grenzen und Annahmen

## Startwerte des Schaltschranks

Diese Werte sind **Annahmen, keine Norm- oder Herstellerwerte**. Passen Sie sie an Ihre Leitungen und Kanäle an: `Datei › Projekteigenschaften …`, Abschnitt Schaltschrank. Den Füllgrad gibt es auch je Kanal, den Mindestabstand je platziertem Gerät. Ein in den Projekteigenschaften geänderter Wert ist mit `geändert` gekennzeichnet; `Auf Startwerte zurück` stellt die Startwerte wieder her.

| Wert | Startwert |
| --- | --- |
| Zulässiger Füllgrad eines Kanals | 40 % |
| Mindestabstand oben und unten | 10 mm |
| Mindestabstand links und rechts | 0 mm |
| Zuschlag je Leitungsende | 100 mm |
| Zuschlag je Flächenwechsel | 500 mm |
| Längenreserve | 10 % |
| Ersatzmaß Bauteil (Breite × Höhe) | 45 × 80 mm |
| Ersatzbreite Klemme | 6 mm |
| Ersatzbreite Zubehör | 2 mm |
| Berührungstoleranz | 0,1 mm |

Außendurchmesser der Einzeladern (für den Füllgrad):

| Querschnitt mm² | Durchmesser mm |
| --- | --- |
| 0,25 | 1,6 |
| 0,34 | 1,8 |
| 0,5 | 2,3 |
| 0,75 | 2,5 |
| 1 | 2,7 |
| 1,5 | 3,2 |
| 2,5 | 3,8 |
| 4 | 4,4 |
| 6 | 5,0 |
| 10 | 6,5 |
| 16 | 7,6 |
| 25 | 9,5 |
| 35 | 11,0 |

Leitungslängen sind **geschätzt**, die wirkliche Lage der Anschlüsse ist nicht bekannt.

## Prüfungen und Normen

Die Regelprüfung gibt Hinweise, keinen Nachweis der Normeinhaltung. Kennbuchstaben und Symbole sind eigene Zeichnungen in Anlehnung an die üblichen Systematiken. Die Fluid- und Verfahrenssymbole sind öffentlich nicht belegt und brauchen eine fachliche Durchsicht.

## Was das Programm nicht kann

- Keine gleichzeitige Arbeit mehrerer Personen und keine Benutzerrechte.
- DXF-Import liefert keine Leitungen.
- Kein Verschnitt und keine Zuschnittliste für Schienen und Kanäle; je Profil ein Fabrikat pro Projekt.
- Kabel zählen nicht in den Kanalfüllgrad.
- Kein 3D-Schaltschrank.
- Tastenkürzel lassen sich nicht ändern.
- Keine automatische Aktualisierung und kein signierter Installer.
- Kein geprüfter Austausch mit fremden CAD- oder SPS-Programmen.
- Das Verhalten bei Stromausfall oder hartem Ausschalten des Rechners ist nicht geprüft. Speichern Sie regelmäßig und sichern Sie Ihre Projektdateien.
- Keine geprüfte Fassung für Linux und macOS.

## Verbinden, Einsetzen und Kontakte

- Kreuzende Leitungen verhindern das automatische Verbinden. Über Eck wird nie verbunden.
- Verbunden wird nur beim Platzieren, nicht beim Verschieben, beim Einfügen oder bei Makros.
- Ob Potenziale zusammenpassen, prüft das Programm vorsichtig: Alle Schaltglieder gelten als schließbar, auch gegeneinander verriegelte. Innerhalb eines Bereichs, in dem Schütze zwei Potenziale zusammenbringen (Wende- oder Stern-Dreieck-Schaltung), bleiben deshalb manche zulässigen Verbindungen zwischen schon angeschlossenen Teilen offen. Neue, getrennte Abgänge sind davon nicht betroffen. Von Hand lässt sich jede Leitung zeichnen.
- Wechsler und Umschalter werden nicht in Leitungen eingesetzt, und ihre Leitungen werden nicht geschlossen.
- Beim Einsetzen in eine Leitung können Nummern gelöscht werden, auch von Hand vergebene und auf anderen Blättern. Siehe [Symbol in eine Leitung setzen](05-leitungen-potenziale.md#symbol-in-eine-leitung-setzen).
- Das Zählen der Kontakte ist eine eigene Festlegung nach verbreiteter Praxis. Es kennt die wirklichen Bezeichnungen Ihres Geräts nicht. Hat der Artikel Funktionen, gelten dessen Bezeichnungen.
- Das Programm merkt sich nicht, ob eine Anschlussbezeichnung von Hand kam. Siehe [Kontakte werden gezählt](04-symbole-betriebsmittel.md#kontakte-werden-gezählt).
- Mehrpolige Hauptkontakte werden nicht gezählt.

## Artikel und Kontakte

- **Verglichen werden nur Kontakte und Anschlüsse.** Strom, Spannung, Leistung und Kurzschlussfestigkeit prüft das Programm nicht, auch nicht beim Vorschlagen und Tauschen. Ob ein Artikel zur Anlage passt, entscheiden Sie.
- Die Vorlagen für Funktionen sind Startwerte nach verbreiteter Praxis, keine Hersteller- oder Normangaben. Es gilt der Aufdruck am Gerät. Bei Fehlerstromschutzschaltern steht am Neutralleiterpol oft `N` statt einer Zahl; die Vorlage sagt nicht, welcher Pol das ist.
- Schaltzeichen ohne Kontakte (Spule, Leuchte, Netzteil) passen nur, wenn Artikel und Schaltzeichen gleich viele Anschlüsse haben. Ein Netzteil mit zusätzlichem Anschluss `PE` am Artikel bekommt deshalb kein Schaltzeichen.
- Bei Geräten ohne Kontakte erkennt das Programm vertauschte Anschlüsse nur an Bezeichnungen, die auch im Schaltzeichen stehen. Bei Teilen mit zwei gleichwertigen Anschlüssen (Spule, Leuchte, Widerstand, Sicherung) meldet es nichts. Bei Motor, Generator und Sensor zählt die Seite.
- Beim Tausch behält ein Kontakt seinen Namen, wenn es ihn am neuen Artikel gibt. Belegt er damit nur einen Teil einer größeren Funktion (eine Hälfte eines Wechslers, einen Pol einer dreipoligen Sicherung), kann diese einem anderen Schaltzeichen fehlen, obwohl der Vorschlag den Artikel nennt.
- Trägt ein Artikel dieselbe Bezeichnung zweimal, kann das Programm die beiden Teile nicht auseinanderhalten.
- Anzug- und abfallverzögerte Wechsler kann das Programm nicht unterscheiden.
- Zwei gleiche Blöcke am selben Gerät haben gleiche Bezeichnungen. Das wird gemeldet, nicht umbenannt.
- Von einem Artikel zählen höchstens 50 Stück je Zuordnung. Zubehör von Zubehör zählt nicht mit.
- Klemmen, Kabel und SPS-Baugruppen haben eigene Angaben. Für sie gibt es keine Funktionen am Artikel, keinen Vorschlag und keinen Tausch.
- Vorschlagen und tauschen geht nur für ein Gerät auf einmal.
- Ein Artikel mit einer ungewöhnlichen Mischung mehrpoliger Hauptkontakte kann im Vorschlag fehlen, obwohl er passt. Zuordnen können Sie ihn trotzdem.
- Zeitrelais: Steht am Artikel nur eine allgemeine `Spule` oder `Relaisspule`, schlägt das Programm ihn für ein gezeichnetes Zeitrelais nicht vor. Wählen Sie im Funktionseditor als Funktionsart `Zeitrelais, anzugsverzögert` oder `Zeitrelais, abfallverzögert` oder ordnen Sie den Artikel von Hand zu.
- Deckt der neue Artikel nach einem Tausch ein Teil ohne Kontakt nicht ab (etwa eine dreipolige Sicherung), nennt das nur der Tausch-Dialog, nicht `Projekt prüfen`.
- Einen Export der Artikel als Tabelle gibt es nicht.

## Drucken, PDF, Bilder und Vorlagen

- **Papier im Drucker:** Welche Formate ein Drucker führt, meldet er nicht. Legt der Treiber ein anderes Papier ein oder skaliert er, stimmt der Maßstab nicht, auch wenn der Ausdruck richtig aussieht. Der Ausdruck auf echten Druckern ist nicht erprobt. [Messen Sie einmal nach](12-import-export.md#maßstab-prüfen).
- Beim Drucken wird nie vergrößert, und es gibt nur ein Blatt je Papierseite. Höchstens 1 000 Blätter je Druck, 99 Exemplare.
- Einzelne Berichtsseiten lassen sich nicht zum Drucken auswählen.
- Sprünge im PDF gibt es nur zu Seiten derselben Datei, keine Netzadressen oder Datenblatt-Links, keine aus dem Vergleichsbericht. Der Kabelplan hat keine Pfadangaben und deshalb keine Sprünge.
- **CMYK:** Bilder in CMYK werden abgelehnt. Speichern Sie sie als RGB.
- **Farbprofile:** Sie werden beim Übernehmen verworfen. Farben eines Fotos können dadurch leicht abweichen. Logos in Bildschirmfarben sind nicht betroffen.
- **Keine SVG-Bilder**, auch kein TIFF oder WebP. Bilder lassen sich nicht zuschneiden, nicht in Symbole setzen und nur in Vierteldrehungen drehen.
- **Gelöschte Bilder** bleiben in der Projektdatei, bis Sie das Projekt das nächste Mal öffnen und danach speichern. So bleibt `Rückgängig` möglich. Geben Sie eine Datei weiter, aus der ein vertrauliches Bild verschwinden soll, dann speichern, schließen, neu öffnen und noch einmal speichern. Gespeicherte Revisionsstände behalten ihre Bilder.
- **Leitungsnummern:** Ändern Sie die Strompfade einer Vorlage, bleiben vergebene Leitungsnummern mit Pfadangabe unverändert. Nummerieren Sie bei Bedarf neu.
- Freie Grafik gibt es nur im Schriftfeld, nicht im übrigen Rahmen.
- Das Schriftfeld weisen Sie vorhandenen Seiten einzeln zu; alle auf einmal geht nicht.
- Reiter werden nicht gespeichert, höchstens 20 sind möglich, und zwei Seiten nebeneinander gibt es nicht.
- Ältere Programmfassungen öffnen neue Dateien nicht. Siehe [PC und Laptop zusammen aktualisieren](20-installation-stoerungen.md#pc-und-laptop-zusammen-aktualisieren).

## Große Projekte

| Vorgang | Grenze |
| --- | --- |
| Projekt als PDF | 20 000 Blätter |
| Excel-Datei (XLSX) | 99 999 Zeilen je Blatt, 1 Million Zellen |

Große Exporte dauern Minuten. Beim Export des Projekts und der Seiten zeigt ein Fenster den Fortschritt; `Abbrechen` oder `Esc` beendet den Export. Beim Import eines sehr großen JSON-Ordners reagiert das Programm einige Sekunden lang nicht.
