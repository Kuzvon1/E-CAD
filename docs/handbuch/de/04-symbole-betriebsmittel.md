---
menu: insert.device, edit.renumberDevices, tools, tools.symbolEditor, tools.importSymbolLibrary, tools.exportSymbolLibrary, tools.updateSymbolsFromLibrary, tools.symbolLibraries
features:
  - Symbolformat mit Anschlusspunkten und Varianten
  - Symbolbibliothek IEC 60617 (≥150 Symbole)
  - Symbol-Editor
  - Wahlschalter mit gemischten Kontakten
  - Betriebsmittelkennzeichnung (IEC 81346) und Auto-BMK
  - Mehrere Symbole pro Betriebsmittel
  - Betriebsmittel-Eigenschaften, Funktionsdefinitionen
  - Kontakte automatisch nummerieren
  - Gerät aus dem Artikel einfügen
  - Kontakte aus dem Vorrat des Artikels
  - Symbolbibliotheken dauerhaft und eigene Bibliotheken
---
# Symbole und Betriebsmittel

## Symbol, Betriebsmittel, Darstellung

Ein **Betriebsmittel** ist das wirkliche Gerät, etwa das Schütz -K1. Es kann mehrere **Darstellungen** haben: die Spule auf einer Seite, die Kontakte auf anderen. Stücklisten und Querverweise entstehen aus den Betriebsmitteln.

## Symbole setzen

Links im Reiter `Symbole`: Bibliothek wählen, Kategorie wählen oder suchen, Symbol doppelklicken oder mit `Platzieren`, dann klicken. Auch Ziehen aus der Liste auf das Blatt geht. `Einfügen › Symbol …` (`Strg+I`, auf der Zeichenfläche Taste `I`) öffnet den Reiter.

![Die Symbolbibliothek mit Suche](../bilder/symbole-bibliothek.png)

Je nach Seitenart werden nur passende Symbole angeboten.

Steht bei einem Symbol `andere Fassung im Projekt`, führt Ihr Projekt unter demselben Namen schon eine abweichende Zeichnung. Beim Platzieren wird die Fassung des Projekts verwendet.

## Vom Artikel auf das Blatt

Ein Artikel kann seine **Funktionen** kennen: Spule, Hauptkontakte, Schließer und Öffner mit ihren Anschlussbezeichnungen. Dann setzen Sie das ganze Gerät mit `Einfügen › Gerät …`. Das Programm reicht Ihnen ein Schaltzeichen nach dem anderen und trägt die Bezeichnungen des Artikels ein.

Das folgende Beispiel führt einmal ganz durch: ein dreipoliges Schütz mit einem Schließer und einem Öffner, danach ein Hilfskontaktblock mit zwei weiteren Schließern. Hersteller und Bestellnummern sind erfunden. Legen Sie zum Üben ein neues Projekt an.

### 1. Artikel anlegen

1. Wählen Sie `Extras › Artikelstamm …` und dann `Neuer Artikel …`.
2. Tragen Sie als Hersteller `Muster`, als Bestellnummer `K-100` und als Bezeichnung `Schütz mit 1 S und 1 Ö` ein.
3. Wählen Sie im Abschnitt `Funktionen` die Vorlage `Schütz, 3-polig, 1 Schließer und 1 Öffner` und klicken Sie auf `Vorlage einsetzen`.
4. Erwartet: vier Zeilen mit `A1/A2`, `1/2 3/4 5/6`, `13/14` und `21/22`. Vergleichen Sie die Bezeichnungen mit dem Aufdruck Ihres Geräts und ändern Sie, was abweicht. Klicken Sie auf `Speichern`.
5. Legen Sie ebenso den Hilfskontaktblock an: Hersteller `Muster`, Bestellnummer `H-200`, Bezeichnung `Hilfskontaktblock 2 S`, Vorlage `Hilfskontaktblock, 2 Schließer`. Speichern Sie ihn und schließen Sie den Artikelstamm mit `Esc`.

Was die Spalten bedeuten, steht unter [Funktionen eines Artikels](08-artikel-stueckliste.md#funktionen-eines-artikels).

### 2. Schütz einfügen und alle Kontakte setzen

1. Wählen Sie `Einfügen › Gerät …`.
2. Suchen Sie nach `K-100` und klicken Sie die Zeile an. Darunter erscheint, was gesetzt wird und was zuerst kommt.
3. Klicken Sie auf `Einfügen`. Die Spule hängt nun am Mauszeiger.

![Der Artikel ist gewählt, darunter stehen seine Funktionen](../bilder/geraet-einfuegen.png)

Klicken Sie nacheinander auf diese Stellen. Nach jedem Klick hängt das nächste Schaltzeichen am Zeiger. Unten in der Statuszeile steht, was gerade dran ist und wie viele noch offen sind.

| Schaltzeichen | Stelle | Bezeichnung |
| --- | --- | --- |
| Spule | X 100, Y 200 | A1/A2 |
| Hauptkontakte | X 160, Y 100 | 1/2 3/4 5/6 |
| Schließer | X 220, Y 100 | 13/14 |
| Öffner | X 260, Y 100 | 21/22 |

![Nach der Spule hängen die Hauptkontakte am Zeiger, die Statuszeile zählt mit](../bilder/geraet-folge.png)

Erwartet: Unten steht „Alle Funktionen des Geräts sind gezeichnet.“ Alle vier Schaltzeichen tragen das Kennzeichen -K1. Querverweise und Kontaktspiegel sind da, und der Artikel ist zugeordnet. Er erscheint also auch in der Stückliste.

### 3. Hilfskontaktblock ergänzen

1. Wählen Sie das Werkzeug `Auswahl` und klicken Sie auf eine Linie der Spule, nicht in ihre leere Mitte. Rechts muss -K1 erscheinen.
2. Wählen Sie `Extras › Artikel zuordnen …`, suchen Sie nach `H-200`, klicken Sie die Zeile an und bestätigen Sie mit `Zuordnen`. Das Schütz hat jetzt zwei Artikel, ihre Kontakte zählen zusammen.
3. Öffnen Sie links den Reiter `Betriebsmittel` und klicken Sie auf den Pfeil vor -K1. Erwartet: Unter den gezeichneten Kontakten stehen `53/54` und `63/64` mit der Marke `frei`.
4. Ziehen Sie `63/64` mit der Maus auf das Blatt, etwa auf X 300, Y 100. Es wird genau dieser Kontakt gesetzt, auch wenn `53/54` noch frei ist.
5. Klicken Sie mit der rechten Maustaste auf -K1 und wählen Sie `Freie Funktionen setzen`. Der letzte freie Kontakt hängt am Zeiger. Klicken Sie auf X 340, Y 100.

![Unter -K1 stehen die gezeichneten und die freien Kontakte](../bilder/geraet-freie-kontakte.png)

### 4. Prüfen

Wählen Sie `Extras › Projekt prüfen` (`F8`). Hinweise auf offene Anschlüsse sind hier normal, denn es ist noch nichts verdrahtet. Zu den Kontakten des Artikels darf nichts gemeldet werden. Zeichnen Sie einen Kontakt mehr, als die Artikel haben, hindert das Programm Sie nicht daran, [meldet](13-pruefung.md#kontakte-und-artikel) es aber.

### Gut zu wissen

- **Reihenfolge:** Zuerst kommt die Hauptfunktion, beim Schütz die Spule. Danach gilt die Reihenfolge der Zeilen im Artikel.
- **Unterbrechen:** `Esc` oder `Rest später setzen` in der Statuszeile beendet die Folge. Was schon gezeichnet ist, bleibt. Auch ein Seitenwechsel beendet sie. Den Rest setzen Sie später aus der [Liste der Betriebsmittel](#die-liste-der-betriebsmittel), auch auf anderen Seiten.
- **Drehen und verbinden** geht wie bei jedem Symbol. Eine Drehung bleibt für die nächsten Schaltzeichen erhalten.
- **Rückgängig:** `Strg+Z` nimmt ein Schaltzeichen nach dem anderen zurück.
- **Artikel ohne Funktionen:** Die Schaltfläche heißt dann `Symbol wählen`. Wählen Sie links ein Symbol und setzen Sie es. Der Artikel wird dem neuen Gerät zugeordnet.
- **„Kein passendes Schaltzeichen gefunden“:** Diese Funktion lässt sich nicht aus dem Artikel setzen, die übrigen schon.
- **Artikel schon im Projekt:** Weicht er vom Stamm ab, fragt das Fenster, welche Daten gelten. Vorgabe ist `Projektkopie behalten`.
- Geräte lassen sich nur auf elektrischen Seiten einfügen.

## Kennzeichen

- Beim Setzen vergibt das Programm ein Kennzeichen mit Buchstabe und Nummer, zum Beispiel -K1. Abschaltbar in den Projekteigenschaften: `Beim Platzieren automatisch kennzeichnen`.
- Dort wählen Sie auch ein oder zwei Kennbuchstaben (`-K1` oder `-KF1`), ob Lücken gefüllt werden und ob je Struktur oder im ganzen Projekt gezählt wird.
- Ändern: rechts `Kennzeichen`. Geben Sie ein vorhandenes Kennzeichen ein, fragt das Programm, ob das Symbol diesem Betriebsmittel zugeordnet werden soll.
- `Bearbeiten › Neu kennzeichnen` vergibt für die gewählten Betriebsmittel neue Nummern.

Die Kennbuchstaben sind an die Systematik nach IEC 81346 angelehnt, ein Nachweis der Normeinhaltung ist das nicht.

## Kontakte kommen vom Artikel

Kennt ein zugeordneter Artikel seine Funktionen, hat das Gerät einen Vorrat an Kontakten. Neue Kontakte bekommen dann ihre Bezeichnungen vom Artikel, auch wenn Sie ein gewöhnliches Symbol mit `Darstellung platzieren` setzen, einen Kontakt zuordnen, einfügen oder eine Seite duplizieren.

- **Mehrere Artikel zählen zusammen**, ebenso die Menge und das Zubehör eines Artikels. Bei Varianten zählt die aktive.
- **Ein Kontakt ist belegt**, sobald seine Bezeichnung am Gerät gezeichnet ist. Das Programm rechnet das jedes Mal neu aus.
- **Vergeben wird der nächste freie Kontakt, der passt.** Schließer, Öffner, Wechsler, verzögerte Kontakte, Hauptkontakte und Überlastkontakte ersetzen einander nicht. Ausnahme: Ein einzelner Schließer oder Öffner darf einen freien Wechsler benutzen, wenn kein passender Einzelkontakt frei ist. Aus 11/12/14 wird dann 11/14 oder 11/12.
- **„Anschlüsse prüfen“** hinter einer Funktion, im Fenster `Gerät einfügen` und in der Statuszeile, heißt: Mehrere Anschlüsse heißen am Artikel anders als im Schaltzeichen. Das Programm setzt sie der Reihe nach. Vergleichen Sie sie mit dem Gerät.
- **Ist nichts Passendes frei**, zählt das Programm weiter wie im nächsten Abschnitt. Die Prüfung meldet den überzähligen Kontakt.
- **Schon Gezeichnetes ändert seine Bezeichnung nicht**, auch nicht, wenn Sie nachträglich einen Artikel zuordnen. Angleichen können Sie es mit [Artikel tauschen](08-artikel-stueckliste.md#vorschlagen-und-tauschen).
- **Von Hand gesetzte Namen** wie `14a` bleiben auch hier. Kopieren Sie einen Kontakt, der so heißt wie ein Kontakt des Artikels, bekommt die Kopie den nächsten freien.

## Kontakte werden gezählt

Hat ein Betriebsmittel keinen Artikel mit Funktionen, zählt das Programm die Kontakte selbst. Kommt ein Kontakt dazu, vergibt es freie Anschlussbezeichnungen. Aus dem zweiten Schließer 13/14 wird so 23/24.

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

Die Bezeichnungen wirklicher Schütze und Hilfskontaktblöcke können abweichen. Beim Zählen kennt das Programm sie nicht. Prüfen Sie die Namen gegen das Gerät, das Sie einbauen, oder tragen Sie die [Funktionen am Artikel](08-artikel-stueckliste.md#funktionen-eines-artikels) ein.

## Die Liste der Betriebsmittel

Links im Reiter `Betriebsmittel` sehen Sie alle Geräte nach Struktur oder flach, mit Filter. `nicht platziert` markiert Geräte ohne Darstellung. Mit der rechten Maustaste: `Öffnen`, `Kennzeichen ändern …`, `Darstellung platzieren`, Artikel zuordnen und `Betriebsmittel löschen`. `Darstellung platzieren` setzt eine weitere Darstellung des gleichen Geräts, etwa einen Kontakt.

Ein Gerät, dessen Artikel Funktionen hat, ist in der Liste zunächst zugeklappt. Der Pfeil davor klappt es auf und wieder zu. Mit der Tastatur gehen dafür `→` und `←`. Zuerst stehen die gezeichneten Funktionen mit Seite und Strompfad, darunter die freien mit der Marke `frei`. Eine freie Funktion setzen Sie so:

- mit der Maus auf das Blatt ziehen,
- doppelklicken oder `Eingabe` drücken, dann auf das Blatt klicken,
- alle nacheinander: rechte Maustaste auf das Gerät, `Freie Funktionen setzen`.

`Bezeichnung mehrfach vorhanden` heißt: Zwei Kontakte des Geräts heißen gleich, zum Beispiel weil Schütz und Block beide 13/14 haben. Berichtigen Sie dann den Artikel.

Rechts tragen Sie Funktionstext, Technische Daten und Bemerkung ein.

## Symbol-Editor

`Extras › Symbol-Editor …`: `Neues Symbol`, ein vorhandenes Projektsymbol oder eine Kopie eines Bibliothekssymbols. Zeichnen Sie Linien, Rechtecke, Kreise und Bögen, setzen Sie `Anschlusspunkt` (nur auf dem Anschlussraster) und Textplatzhalter für das Kennzeichen, dann `Im Projekt speichern`. Vorher zeigt die Prüfung, was fehlt. Speichern ändert alle gesetzten Instanzen dieses Symbols. Mit `In Bibliothek speichern …` legen Sie es zusätzlich in eine [eigene Bibliothek](#ein-symbol-in-die-eigene-bibliothek-speichern), damit Sie es in anderen Projekten haben.

**Wahlschalter mit Öffner und Schließer:** Wählen Sie unter `Kontaktart` den Eintrag `je Durchgang verschieden` und legen Sie darunter für jeden Kontakt Schließer oder Öffner fest. Ein Durchgang entsteht zwischen einem Anschluss nach oben und einem nach unten; neue Anschlusspaare erscheinen von selbst in der Liste. Teilen sich Öffner und Schließer einen Anschluss, passt dazu am Artikel ein Wechsler, nicht zwei getrennte Kontakte.

## Bibliotheken

Eigene Symbolbibliotheken bleiben dauerhaft. Sie gehören Ihnen und nicht einem Projekt. Jedes Projekt behält zusätzlich eine eigene Kopie der Symbole, die es benutzt.

`Extras › Symbolbibliotheken …` (auch ohne offenes Projekt) oder `Bibliotheken verwalten …` im Reiter `Symbole` öffnet das Fenster `Symbolbibliotheken`:

![Das Fenster Symbolbibliotheken mit einer eigenen Bibliothek](../bilder/bibliotheken.png)

- `Bibliothek importieren …` (oder `Extras › Symbolbibliothek importieren …`) übernimmt eine Bibliotheksdatei. Sie ist auch nach dem Neustart da.
- `Exportieren …` gibt eine eigene Bibliothek als Datei weiter, zum Beispiel an den Laptop.
- `Entfernen` legt ihre Datei nach Rückfrage in den Papierkorb. Benutzte Symbole bleiben im Projekt.

**Eine Bibliothek gibt es schon?** Vor dem Ersetzen fragt das Programm und sagt, ob die Datei neuer oder älter ist oder bei gleicher Version einen anderen Inhalt hat. `Ersetzen` legt die alte Fassung in den Papierkorb. Ist dieselbe Fassung schon vorhanden, gibt es nichts zu ersetzen.

**Nicht geladene Dateien:** Kann eine Bibliotheksdatei nicht gelesen werden, erscheint nach dem Start ein Hinweis mit `Anzeigen`. Im Fenster steht der Grund. Die Datei bleibt liegen, das Programm startet trotzdem.

### Ein Symbol in die eigene Bibliothek speichern

1. Öffnen Sie `Extras › Symbol-Editor …` und zeichnen Sie das Symbol oder öffnen Sie ein vorhandenes. Die Prüfung darf nichts Fehlendes melden.
2. Klicken Sie auf `In Bibliothek speichern …`.
3. Wählen Sie unter `Bibliothek` eine vorhandene oder `Neue Bibliothek` mit einem Namen.
4. Klicken Sie auf `Speichern`. Gibt es den Schlüssel dort schon, fragt das Programm, ob Sie ihn ersetzen wollen.

Eine neue Bibliothek beginnt bei Version 1.0.0, jedes Speichern erhöht die letzte Stelle. Das Speichern in die Bibliothek ändert Ihr Projekt nicht. Dafür gibt es `Im Projekt speichern`.

### Projekte auf den neuen Stand bringen

- `Extras › Symbole aus Bibliothek aktualisieren` übernimmt neuere Fassungen der Symbole in das offene Projekt, aus mitgelieferten und eigenen Bibliotheken. Ohne diesen Befehl ändert sich ein Projekt nie.
- `Extras › Projektsymbole exportieren …` speichert die im Projekt selbst gezeichneten Symbole als Bibliotheksdatei.
