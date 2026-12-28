# Beispiel-Plugin „Funktionstexte“

Das Plugin findet Betriebsmittel, die gezeichnet sind, aber noch keinen Funktionstext haben.

## Installieren

1. In ECAD Studio ein Projekt öffnen.
2. **Extras > Erweiterungen …** wählen, dann **Plugin installieren …**.
3. In diesem Ordner die Datei `plugin.json` auswählen.
4. Die Rückfrage nennt die Rechte: Projekt lesen und ändern. Mit **Installieren** bestätigen.

## Benutzen

- **Betriebsmittel ohne Funktionstext** zeigt eine Tabelle unter der Zeichnung. Ein Klick auf eine Zeile
  springt zum Betriebsmittel.
- **Funktionstexte eintragen …** fragt nach einem Muster, zum Beispiel `Antrieb {bmk}`. `{bmk}` wird durch
  das Kennzeichen ersetzt, `{seite}` durch den Seitentitel. **Bearbeiten > Rückgängig** nimmt alle Texte
  in einem Schritt zurück.

Ist die Revision geprüft oder freigegeben, ändert das Plugin nichts.

## Eigene Plugins

Ein Plugin ist ein Ordner mit `plugin.json` und `main.js`. Die Schnittstelle steht in `ecad-plugin.d.ts`
(auch über **Erweiterungen > Typdatei speichern …**). Wer in TypeScript schreibt, übersetzt selbst, und
zwar in diesem Ordner; die Einstellungen stehen in `tsconfig.json`:

```
tsc -p tsconfig.json
```

Nach jeder Änderung an den Dateien muss das Plugin neu installiert werden.
