# ADR 0056 – AutomationML: Abgleich mit Schema und Vereinsempfehlung

Status: angenommen (M9-Planung, 2026-12-22; Nutzungsrecht an der Empfehlung vom Anwender zu klären). Ergänzt ADR 0042.

## Kontext
ADR 0042 ließ offen: Prüfung gegen das CAEX-Schema und eine Abbildung auf die Empfehlung des AutomationML e. V. für die Projektkonfiguration von Steuerungen. Geprüft am 2026-12-22 durch Lesen öffentlicher Seiten; nichts wurde heruntergeladen.

**Belegt**
| Angabe | Quelle |
|---|---|
| Passende Empfehlung: „Automation Project Configuration“ (AR APC), Version 1.4.0, Juli 2023, mit Bibliotheken; Zweck ist der Austausch der Hardwarekonfiguration zwischen Elektro-CAD und SPS-Werkzeug | [1], [2] |
| Sie steht als ZIP ohne genannte Registrierung auf der Download-Seite; Nutzungsbedingungen nennt die Seite nicht | [1] |
| Das Impressum des Vereins verlangt für Vervielfältigung, Bearbeitung und Verbreitung der Inhalte seiner Webseiten schriftliche Zustimmung; Downloads und Kopien der Seite nur privat und nicht kommerziell | [3] |
| Teil 1 der Spezifikation wird als „Edition 2.10“ geführt (an anderer Stelle derselben Seite „2.1“) | [1] |
| CAEX-3.0-Schema liegt im Repository des Vereins. Das Repository steht unter MIT-Lizenz (Inhaber „AutomationML“, 2026); die Schemadatei selbst enthält keinen Lizenzhinweis | [4], [5], [6] |
| `SuperiorStandardVersion` ist optional und wiederholbar; die Elementfolgen aus ADR 0042 stimmen | [6] |

**Nicht belegt**
- Klassen- und Attributnamen der AR APC: Sie stehen nur im ZIP. Auf lesbaren Seiten ließen sie sich nicht finden.
- Ob das Impressum auch für die Spezifikations-ZIPs gilt und ob Klassennamen und Bibliotheken in einem Programm unter Apache-2.0 verwendet und weitergegeben werden dürfen.
- Ob die MIT-Lizenz des Repositorys die Schemadatei wirklich umfasst; CAEX ist Teil von IEC 62424.

## Entscheidung
- **Keine Schemadatei und keine Vereinsbibliothek im Repo**, solange die Rechte offen sind.
- **Strukturprüfung im Test:** io bekommt im Testordner einen eigenen Prüfer mit selbst formulierten Regeln aus [6] (erlaubte Kinder, Reihenfolge, Pflichtattribute, Häufigkeit), angewandt auf unsere Ausgabe. Das ist keine vollständige Schemavalidierung und wird auch nicht so genannt.
- **`SuperiorStandardVersion` bleibt `AutomationML 2.10`.** Die Edition ist jetzt durch [1] gestützt, die genaue Schreibweise des Werts nicht.
- **Das AR-APC-Profil wird zurückgestellt**, bis der Anwender das Nutzungsrecht geklärt und das Paket bereitgestellt hat. Dann folgt es als eigene Aufgabe (Plan M9, T9) auf dem vorhandenen `PlcExchangeModel`. Namen aus Sekundärquellen zu erraten, ergäbe Dateien, die nach Standard aussehen und keiner sind.
- Fremde AML-Dateien lehnt der Leser weiter verständlich ab.

## Folgen
- Import und Export von AutomationML bleiben auf dem Stand M7: verlustfrei zwischen ECAD-Studio-Projekten, von einem SPS-Werkzeug nicht zugesagt. FEATURES führt die Zeile als „in Arbeit“, bis T9 erledigt ist.
- Für den Austausch mit SPS-Werkzeugen bleibt die CSV der praktische Weg.

## Quellen
[1] <https://www.automationml.org/download-archive/>
[2] <https://www.automationml.org/news/new-version-of-the-ar-apc-is-now-available/>
[3] <https://www.automationml.org/legal-notice/>
[4] <https://github.com/AutomationML/automationml-python>
[5] <https://raw.githubusercontent.com/AutomationML/automationml-python/main/LICENSE>
[6] <https://raw.githubusercontent.com/AutomationML/automationml-python/main/schemas/caex/CAEX_ClassModel_V.3.0.xsd>

## Nachtrag 2026-12-22: Auskunft des Vereins
Der Anwender hat beim AutomationML e. V. angerufen und teilt mit: „das geht klar“ (2026-12-22). Damit ist T9 freigegeben. Die Zusage ist mündlich; Wortlaut und Bedingungen (Namensnennung, Weitergabe der Bibliotheksdatei) liegen nicht vor. Bis sie schriftlich vorliegt, kommen weder Dokumente noch Bibliotheksdateien des Vereins ins Repository, nur eigener Code mit Quellenangabe.

## Nachtrag 2026-12-22: schriftliche Bestätigung

Der AutomationML e. V. hat dem Anwender per E-Mail bestätigt (vom Anwender am 2026-12-22 weitergegeben):

- ECAD Studio darf die Bezeichnungen und Strukturen der AR APC, Version 1.4.0 (Rollen-, Schnittstellen- und Systemeinheitsklassen), im Programmcode verwenden, um solche AutomationML-Dateien zu erzeugen und zu lesen, und unter Apache-2.0 veröffentlicht werden.
- Auflage 1: Verein und Spezifikation (AR APC, Version 1.4.0) in Dokumentation oder Lizenzhinweisen nennen. Umgesetzt in `NOTICE`.
- Auflage 2: Die originalen Bibliotheksdateien liegen weder dem Quellcode noch dem Programm bei; stattdessen Verweis auf die offizielle Download-Quelle <https://www.automationml.org/download-archive/>.

Das ersetzt den Vorbehalt im vorigen Nachtrag. Auch Tests und Fixtures enthalten keine Kopie der Bibliotheken.

## Nachtrag 2026-12-22: Umsetzung
Abbildung, Profilwahl und Verluste stehen in ADR 0057.
