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
          message: 'Das Makro „{{name}}“ gibt es schon in der Bibliothek.',
          detail: 'Datei: {{fileName}}',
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
          message: 'The library already contains the macro “{{name}}”.',
          detail: 'File: {{fileName}}',
          skip: 'Skip',
          replace: 'Replace',
          copy: 'Keep a copy',
          all: 'Apply to all remaining files',
        },
      },
    },
  },
} as const;
