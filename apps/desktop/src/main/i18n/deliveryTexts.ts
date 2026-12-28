/** Texte der nativen Dialoge und Fenster aus M12 (Wiederherstellung, Absturz, Diagnose, Lizenzen, Über). */
export const deliveryTexts = {
  de: {
    delivery: {
      recovery: {
        title: 'Wiederherstellung',
        message: 'Für „{{name}}“ gibt es nicht gespeicherte Änderungen ({{index}} von {{total}}).',
        unnamed: 'ein nicht lesbares Projekt',
        detail:
          'ECAD Studio wurde nicht ordnungsgemäß beendet.\nDatei: {{file}}\nLetzte Änderung: {{time}}\n\nDie Datei wird nicht verändert, solange Sie nicht selbst speichern. „Später“ lässt den Stand bis zu 14 Tage liegen.',
        noFile: 'noch nie gespeichert oder unbekannt',
        recover: 'Wiederherstellen',
        later: 'Später',
        discard: 'Verwerfen',
        discardTitle: 'Stand verwerfen',
        discardMessage: 'Nicht gespeicherte Änderungen von „{{name}}“ endgültig verwerfen?',
        discardConfirm: 'Endgültig verwerfen',
        cancel: 'Abbrechen',
        failedTitle: 'Wiederherstellung nicht möglich',
        failedDetail: 'Die Arbeitskopie bleibt unverändert im Ordner:\n{{folder}}',
      },
      crash: {
        title: 'Oberfläche abgestürzt',
        message: 'Die Oberfläche von ECAD Studio ist abgestürzt.',
        detail:
          'Ihre bestätigten Änderungen sind erhalten. Nach dem Beenden werden sie beim nächsten Start zur Wiederherstellung angeboten.',
        reload: 'Neu laden',
        quit: 'Beenden',
        repeated: 'Die Oberfläche ist wiederholt abgestürzt. ECAD Studio wird beendet.',
      },
      diagnostics: {
        title: 'Diagnosepaket – Inhalt prüfen',
        intro:
          'Genau dieser Inhalt wird gespeichert. Er enthält keine Projektinhalte, Namen oder Dateipfade und wird nirgendwohin gesendet.',
        save: 'Speichern …',
        cancel: 'Abbrechen',
        saveTitle: 'Diagnosepaket speichern',
        filter: 'JSON-Datei',
        failed: 'Das Diagnosepaket konnte nicht gespeichert werden.',
      },
      licenses: {
        title: 'Lizenzen',
        intro:
          'Lizenzen der mitgelieferten Bestandteile. Die Lizenzen von Chromium liegen als LICENSES.chromium.html neben dem Programm.',
        openFolder: 'Programmordner öffnen',
        close: 'Schließen',
      },
      about: {
        title: 'Über ECAD Studio',
        message: 'ECAD Studio {{version}}',
        detail: 'Lizenz: Apache-2.0\nElectron {{electron}}, Chromium {{chromium}}',
      },
      manual: {
        title: 'Handbuch',
        missing: 'Das Handbuch ist in dieser Fassung nicht enthalten.',
      },
    },
  },
  en: {
    delivery: {
      recovery: {
        title: 'Recovery',
        message: 'There are unsaved changes for “{{name}}” ({{index}} of {{total}}).',
        unnamed: 'an unreadable project',
        detail:
          'ECAD Studio did not shut down properly.\nFile: {{file}}\nLast change: {{time}}\n\nThe file is not modified until you save it yourself. “Later” keeps this state for up to 14 days.',
        noFile: 'never saved or unknown',
        recover: 'Recover',
        later: 'Later',
        discard: 'Discard',
        discardTitle: 'Discard changes',
        discardMessage: 'Permanently discard the unsaved changes of “{{name}}”?',
        discardConfirm: 'Discard permanently',
        cancel: 'Cancel',
        failedTitle: 'Recovery not possible',
        failedDetail: 'The working copy remains unchanged in the folder:\n{{folder}}',
      },
      crash: {
        title: 'Interface crashed',
        message: 'The ECAD Studio interface has crashed.',
        detail:
          'Your confirmed changes are kept. If you quit, they are offered for recovery at the next start.',
        reload: 'Reload',
        quit: 'Quit',
        repeated: 'The interface crashed repeatedly. ECAD Studio will quit.',
      },
      diagnostics: {
        title: 'Diagnostics package – review',
        intro:
          'Exactly this content will be saved. It contains no project content, names or file paths and is not sent anywhere.',
        save: 'Save …',
        cancel: 'Cancel',
        saveTitle: 'Save diagnostics package',
        filter: 'JSON file',
        failed: 'The diagnostics package could not be saved.',
      },
      licenses: {
        title: 'Licenses',
        intro:
          'Licenses of the bundled components. The Chromium licenses are in LICENSES.chromium.html next to the program.',
        openFolder: 'Open program folder',
        close: 'Close',
      },
      about: {
        title: 'About ECAD Studio',
        message: 'ECAD Studio {{version}}',
        detail: 'License: Apache-2.0\nElectron {{electron}}, Chromium {{chromium}}',
      },
      manual: {
        title: 'Manual',
        missing: 'The manual is not included in this version.',
      },
    },
  },
} as const;
