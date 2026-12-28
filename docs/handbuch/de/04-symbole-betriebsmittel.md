---
menu: edit.renumberDevices, tools, tools.symbolEditor, tools.importSymbolLibrary, tools.exportSymbolLibrary, tools.updateSymbolsFromLibrary
features:
  - Symbolformat mit Anschlusspunkten und Varianten
  - Symbolbibliothek IEC 60617 (≥150 Symbole)
  - Symbol-Editor
  - Betriebsmittelkennzeichnung (IEC 81346) und Auto-BMK
  - Mehrere Symbole pro Betriebsmittel
  - Betriebsmittel-Eigenschaften, Funktionsdefinitionen
---
# Symbole und Betriebsmittel

## Symbol, Betriebsmittel, Darstellung

Ein **Betriebsmittel** ist das wirkliche Gerät, etwa das Schütz -K1. Es kann mehrere **Darstellungen** haben: die Spule auf einer Seite, die Kontakte auf anderen. Stücklisten und Querverweise entstehen aus den Betriebsmitteln.

## Symbole setzen

Links im Reiter `Symbole`: Bibliothek wählen, Kategorie wählen oder suchen, Symbol doppelklicken oder mit `Platzieren`, dann klicken. Auch Ziehen aus der Liste auf das Blatt geht. `Einfügen › Symbol …` (`Strg+I`, auf der Zeichenfläche Taste `I`) öffnet den Reiter.

![Die Symbolbibliothek mit Suche](../bilder/symbole-bibliothek.png)

Je nach Seitenart werden nur passende Symbole angeboten.

Steht bei einem Symbol `andere Fassung im Projekt`, führt Ihr Projekt unter demselben Namen schon eine abweichende Zeichnung. Beim Platzieren wird die Fassung des Projekts verwendet.

## Kennzeichen

- Beim Setzen vergibt das Programm ein Kennzeichen mit Buchstabe und Nummer, zum Beispiel -K1. Abschaltbar in den Projekteigenschaften: `Beim Platzieren automatisch kennzeichnen`.
- Dort wählen Sie auch ein oder zwei Kennbuchstaben (`-K1` oder `-KF1`), ob Lücken gefüllt werden und ob je Struktur oder im ganzen Projekt gezählt wird.
- Ändern: rechts `Kennzeichen`. Geben Sie ein vorhandenes Kennzeichen ein, fragt das Programm, ob das Symbol diesem Betriebsmittel zugeordnet werden soll.
- `Bearbeiten › Neu kennzeichnen` vergibt für die gewählten Betriebsmittel neue Nummern.

Die Kennbuchstaben sind an die Systematik nach IEC 81346 angelehnt, ein Nachweis der Normeinhaltung ist das nicht.

## Die Liste der Betriebsmittel

Links im Reiter `Betriebsmittel` sehen Sie alle Geräte nach Struktur oder flach, mit Filter. `nicht platziert` markiert Geräte ohne Darstellung. Mit der rechten Maustaste: `Öffnen`, `Kennzeichen ändern …`, `Darstellung platzieren`, Artikel zuordnen und `Betriebsmittel löschen`. `Darstellung platzieren` setzt eine weitere Darstellung des gleichen Geräts, etwa einen Kontakt.

Rechts tragen Sie Funktionstext, Technische Daten und Bemerkung ein.

## Symbol-Editor

`Extras › Symbol-Editor …`: `Neues Symbol`, ein vorhandenes Projektsymbol oder eine Kopie eines Bibliothekssymbols. Zeichnen Sie Linien, Rechtecke, Kreise und Bögen, setzen Sie `Anschlusspunkt` (nur auf dem Anschlussraster) und Textplatzhalter für das Kennzeichen, dann `Im Projekt speichern`. Vorher zeigt die Prüfung, was fehlt. Speichern ändert alle gesetzten Instanzen dieses Symbols.

## Bibliotheken

- `Extras › Projektsymbole exportieren …` speichert Ihre eigenen Symbole als Bibliotheksdatei.
- `Extras › Symbolbibliothek importieren …` lädt eine solche Datei. Sie steht **nur bis zum Beenden** zur Verfügung. Benutzte Symbole bleiben im Projekt erhalten.
- `Extras › Symbole aus Bibliothek aktualisieren` übernimmt neuere Fassungen der mitgelieferten Symbole in das Projekt.
