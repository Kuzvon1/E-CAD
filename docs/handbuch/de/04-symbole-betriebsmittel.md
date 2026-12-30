---
menu: insert.device, edit.renumberDevices, tools, tools.symbolEditor, tools.importSymbolLibrary, tools.exportSymbolLibrary, tools.updateSymbolsFromLibrary
features:
  - Symbolformat mit Anschlusspunkten und Varianten
  - Symbolbibliothek IEC 60617 (≥150 Symbole)
  - Symbol-Editor
  - Betriebsmittelkennzeichnung (IEC 81346) und Auto-BMK
  - Mehrere Symbole pro Betriebsmittel
  - Betriebsmittel-Eigenschaften, Funktionsdefinitionen
  - Kontakte automatisch nummerieren
---
# Symbole und Betriebsmittel

## Symbol, Betriebsmittel, Darstellung

Ein **Betriebsmittel** ist das wirkliche Gerät, etwa das Schütz -K1. Es kann mehrere **Darstellungen** haben: die Spule auf einer Seite, die Kontakte auf anderen. Stücklisten und Querverweise entstehen aus den Betriebsmitteln.

## Symbole setzen

Links im Reiter `Symbole`: Bibliothek wählen, Kategorie wählen oder suchen, Symbol doppelklicken oder mit `Platzieren`, dann klicken. Auch Ziehen aus der Liste auf das Blatt geht. `Einfügen › Symbol …` (`Strg+I`, auf der Zeichenfläche Taste `I`) öffnet den Reiter. `Einfügen › Gerät …` ist noch nicht verfügbar und ausgegraut.

![Die Symbolbibliothek mit Suche](../bilder/symbole-bibliothek.png)

Je nach Seitenart werden nur passende Symbole angeboten.

Steht bei einem Symbol `andere Fassung im Projekt`, führt Ihr Projekt unter demselben Namen schon eine abweichende Zeichnung. Beim Platzieren wird die Fassung des Projekts verwendet.

## Kennzeichen

- Beim Setzen vergibt das Programm ein Kennzeichen mit Buchstabe und Nummer, zum Beispiel -K1. Abschaltbar in den Projekteigenschaften: `Beim Platzieren automatisch kennzeichnen`.
- Dort wählen Sie auch ein oder zwei Kennbuchstaben (`-K1` oder `-KF1`), ob Lücken gefüllt werden und ob je Struktur oder im ganzen Projekt gezählt wird.
- Ändern: rechts `Kennzeichen`. Geben Sie ein vorhandenes Kennzeichen ein, fragt das Programm, ob das Symbol diesem Betriebsmittel zugeordnet werden soll.
- `Bearbeiten › Neu kennzeichnen` vergibt für die gewählten Betriebsmittel neue Nummern.

Die Kennbuchstaben sind an die Systematik nach IEC 81346 angelehnt, ein Nachweis der Normeinhaltung ist das nicht.

## Kontakte werden gezählt

Kommt ein Kontakt an ein Betriebsmittel, das schon Kontakte hat, vergibt das Programm freie Anschlussbezeichnungen. Aus dem zweiten Schließer 13/14 wird so 23/24.

Bei Hilfskontakten zählt nur die erste Ziffer, die Ordnungsziffer. Sie gilt für alle Hilfskontakte des Geräts gemeinsam. Die zweite Ziffer, die Funktionsziffer, bleibt. Ist die Ordnungsziffer frei, bleibt der Name. Ist sie belegt, nimmt das Programm die nächste freie bis 8, danach beginnt es wieder bei 1.

| Schon am Gerät | Neu dazu | Ergebnis |
| --- | --- | --- |
| nichts | Schließer | 13/14 |
| 13/14 | Schließer | 23/24 |
| 13/14, 23/24 | Öffner | 31/32 |
| 13/14, 21/22 | Schließer | 33/34 |
| 11/12/14 | Wechsler | 21/22/24 |
| 57/58 | Schließer, anzugverzögert | 67/68 |
| 1/2 | Hauptkontakt, einpolig | 3/4 |

- Ein Wechsler zählt als ein Kontakt. Hat ein Symbol mehrere Kontakte, zählt jeder für sich.
- Auch Zeitkontakte zählen so. 67/68 ist in der Bibliothek zugleich die Vorgabe des abfallverzögerten Schließers. Die Ziffern sagen also nichts über die Art der Verzögerung, das zeigt das Schaltzeichen.
- Einpolige Hauptkontakte zählen 1/2, 3/4, 5/6, 7/8.
- Die Ordnungsziffer 9 wird nie vergeben. Sie bleibt den Überlastkontakten 95 bis 98.

**Wann gezählt wird:** beim Platzieren einer weiteren Darstellung, beim Zuordnen zu einem anderen Betriebsmittel, beim Einfügen oder Duplizieren mit `Beibehalten`, bei einem Makro, das an ein vorhandenes Betriebsmittel kommt, und beim Duplizieren einer Seite. Kommen mehrere Kontakte auf einmal, zählt das Programm nach Seite, dann von links nach rechts, dann von oben nach unten.

**Was nicht gezählt wird:**

- Kontakte, die schon an dem Gerät hängen. Ihre Namen ändern sich nie von selbst.
- Beim Einfügen mit `Neu vergeben` bleiben die Namen wie in der Vorlage, auch doppelte.
- Mehrpolige Hauptkontakte. Ihre Namen gehören zu L1, L2 und L3.
- Klemmen, Stecker und SPS-Anschlüsse.
- Fluidplan, Verfahrensplan und `Übersichtsplan (einpolig)`.

**Von Hand gesetzte Namen:** Passt ein Name nicht zum Muster des Symbols, etwa `14a`, bleibt er immer. Ein Name im Muster, etwa 43/44, bleibt nur, solange seine Ordnungsziffer am Zielgerät frei ist. Sonst zählt das Programm weiter, auch wenn Sie ihn selbst eingetragen hatten.

Zeichnen Sie denselben Kontakt ein zweites Mal, etwa auf einer Übersichtsseite, bekommt er eine neue Ziffer. Tragen Sie dann die gewünschte Bezeichnung rechts unter `Anschlussbezeichnungen` ein. Findet das Programm keinen freien Namen, bleibt der alte, und `Projekt prüfen` meldet die Doppelung.

Die Bezeichnungen wirklicher Schütze und Hilfsschalterblöcke können abweichen. Das Programm kennt sie nicht. Prüfen Sie die Namen gegen das Gerät, das Sie einbauen.

## Die Liste der Betriebsmittel

Links im Reiter `Betriebsmittel` sehen Sie alle Geräte nach Struktur oder flach, mit Filter. `nicht platziert` markiert Geräte ohne Darstellung. Mit der rechten Maustaste: `Öffnen`, `Kennzeichen ändern …`, `Darstellung platzieren`, Artikel zuordnen und `Betriebsmittel löschen`. `Darstellung platzieren` setzt eine weitere Darstellung des gleichen Geräts, etwa einen Kontakt.

Rechts tragen Sie Funktionstext, Technische Daten und Bemerkung ein.

## Symbol-Editor

`Extras › Symbol-Editor …`: `Neues Symbol`, ein vorhandenes Projektsymbol oder eine Kopie eines Bibliothekssymbols. Zeichnen Sie Linien, Rechtecke, Kreise und Bögen, setzen Sie `Anschlusspunkt` (nur auf dem Anschlussraster) und Textplatzhalter für das Kennzeichen, dann `Im Projekt speichern`. Vorher zeigt die Prüfung, was fehlt. Speichern ändert alle gesetzten Instanzen dieses Symbols.

## Bibliotheken

- `Extras › Projektsymbole exportieren …` speichert Ihre eigenen Symbole als Bibliotheksdatei.
- `Extras › Symbolbibliothek importieren …` lädt eine solche Datei. Sie steht **nur bis zum Beenden** zur Verfügung. Benutzte Symbole bleiben im Projekt erhalten.
- `Extras › Symbole aus Bibliothek aktualisieren` übernimmt neuere Fassungen der mitgelieferten Symbole in das Projekt.
