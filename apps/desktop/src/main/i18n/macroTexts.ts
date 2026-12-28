/** Texte der nativen Makro-Dialoge (nur Main). */
export const macroTexts = {
  de: {
    dialog: {
      macros: {
        filter: 'Makrodatei',
        import: { title: 'Makros importieren' },
        export: { title: 'Makro exportieren' },
        conflict: {
          title: 'Makro bereits vorhanden',
          message:
            'Die Datei enthält „{{name}}“. Das ist eine Fassung Ihres Makros „{{existing}}“.',
          detail: 'Datei: {{fileName}}\n„Ersetzen“ legt die bisherige Fassung in den Papierkorb.',
          skip: 'Überspringen',
          replace: 'Ersetzen',
          copy: 'Als Kopie',
          all: 'Für alle weiteren Dateien übernehmen',
        },
      },
    },
  },
  en: {
    dialog: {
      macros: {
        filter: 'Macro file',
        import: { title: 'Import macros' },
        export: { title: 'Export macro' },
        conflict: {
          title: 'Macro already exists',
          message: 'The file contains “{{name}}”. It is a version of your macro “{{existing}}”.',
          detail: 'File: {{fileName}}\n“Replace” moves the current version to the recycle bin.',
          skip: 'Skip',
          replace: 'Replace',
          copy: 'Keep a copy',
          all: 'Apply to all remaining files',
        },
      },
    },
  },
} as const;
