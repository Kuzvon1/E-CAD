/** Feste Namen der Austauschdatei (ADR 0063). Schreiber und Leser benutzen dieselben. */
import { TranslationColumns } from '@ecad/core';
import type { Language, TranslationScope } from '@ecad/core';

export const SheetName: Readonly<Record<Language, string>> = {
  de: 'Übersetzungen',
  en: 'Translations',
};

export const ScopeNames: Readonly<Record<TranslationScope, Readonly<Record<Language, string>>>> = {
  all: { de: 'Alle', en: 'All' },
  device: { de: 'Betriebsmittel', en: 'Device' },
  terminal: { de: 'Klemme/Pin', en: 'Terminal/pin' },
  groupMarker: { de: 'Gruppenschild', en: 'Group marker' },
  page: { de: 'Seite', en: 'Page' },
  structure: { de: 'Struktur', en: 'Structure' },
  graphicText: { de: 'Freitext', en: 'Drawing text' },
  plcChannel: { de: 'SPS-Kanal', en: 'PLC channel' },
  potential: { de: 'Potenzial', en: 'Potential' },
  article: { de: 'Artikel', en: 'Article' },
  cableType: { de: 'Kabeltyp', en: 'Cable type' },
  terminalType: { de: 'Klemmentyp', en: 'Terminal type' },
  cabinet: { de: 'Schaltschrank', en: 'Cabinet' },
  reportTitle: { de: 'Berichtstitel', en: 'Report title' },
  project: { de: 'Projekt', en: 'Project' },
  projectProperty: { de: 'Projekteigenschaft', en: 'Project property' },
  revision: { de: 'Revision', en: 'Revision' },
  templateText: { de: 'Vorlagentext', en: 'Template text' },
  plcModule: { de: 'SPS-Baugruppe', en: 'PLC module' },
};

/** Kopf der Quelltextspalte mit der Quellsprache, z. B. `Quelltext (de)`. */
export const sourceHeader = (language: Language, source: string): string =>
  `${TranslationColumns.source[language]} (${source})`;
