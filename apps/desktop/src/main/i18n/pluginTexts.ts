/** Texte der nativen Plugin-Dialoge (nur Main). */
export const pluginTexts = {
  de: {
    dialog: {
      plugins: {
        install: { title: 'Plugin installieren: plugin.json wählen' },
        consent: {
          title: 'Plugin installieren',
          message: 'Plugin „{{name}}“ installieren?',
          update: 'Installiertes Plugin durch „{{name}}“ ersetzen?',
          author: 'Autor: {{author}}',
          noAuthor: 'nicht angegeben',
          version: 'Version {{version}} ({{id}})',
          rights: 'Das Plugin darf:',
          permissions: {
            read: 'das gesamte geöffnete Projekt lesen',
            write: 'das geöffnete Projekt ändern',
            none: 'nur Meldungen, Tabellen und Formulare anzeigen',
          },
          trust: 'Installieren Sie nur Plugins aus einer Quelle, der Sie vertrauen.',
          cancel: 'Abbrechen',
          confirm: 'Installieren',
        },
        types: { title: 'Typdatei für Plugins speichern', filter: 'TypeScript-Typdatei' },
      },
    },
  },
  en: {
    dialog: {
      plugins: {
        install: { title: 'Install plugin: choose plugin.json' },
        consent: {
          title: 'Install plugin',
          message: 'Install the plugin “{{name}}”?',
          update: 'Replace the installed plugin with “{{name}}”?',
          author: 'Author: {{author}}',
          noAuthor: 'not stated',
          version: 'Version {{version}} ({{id}})',
          rights: 'The plugin may:',
          permissions: {
            read: 'read the whole open project',
            write: 'change the open project',
            none: 'only show messages, tables and forms',
          },
          trust: 'Only install plugins from a source you trust.',
          cancel: 'Cancel',
          confirm: 'Install',
        },
        types: { title: 'Save the plugin type file', filter: 'TypeScript declaration file' },
      },
    },
  },
} as const;
