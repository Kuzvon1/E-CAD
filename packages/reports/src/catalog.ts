import type { Language, ReportTextCatalog, ReportWarning } from '@ecad/core';

/**
 * Texte der Berichte (ADR 0032): eigener Katalog de/en, unabhängig von der Oberflächensprache, damit
 * Golden-Tests ohne die App laufen. Schlüssel nur ergänzen, nie umbenennen (Golden-Dateien).
 *
 * Gruppen:
 * - `titles.<kind>`, `abbreviations.<kind>`: Berichtstitel und Kürzel der Seitenkennung (`KLP/2`).
 * - `columns.<kind>.<key>`: Spaltenköpfe (Schlüssel aus `ReportColumnKeys`); Klemmen-/Kabelplan wie die
 *   handgeschriebenen Golden-Tabellen (core/test/fixtures/m5).
 * - `groups.*`: Gruppenkopf (`Klemmenleiste =A1+S1-X1 – Einspeisung`).
 * - `values.*`: formatierte Werte (Art, Zubehör, Verbindungsart).
 * - `remarks.*`: berechnete Bemerkungen im Kabelplan.
 * - `warnings.*`: Warnzeilen (`ReportWarning.messageKey`), Platzhalter `{param}`.
 * - `page.*`: Texte des Seitenlayouts.
 */
export const reportTextCatalog: ReportTextCatalog = {
  de: {
    'titles.terminalPlan': 'Klemmenplan',
    'titles.cablePlan': 'Kabelplan',
    'titles.connectionList': 'Verbindungsliste',
    'abbreviations.terminalPlan': 'KLP',
    'abbreviations.cablePlan': 'KBP',
    'abbreviations.connectionList': 'VBL',

    'columns.terminalPlan.strip': 'Klemmenleiste',
    'columns.terminalPlan.position': 'Pos.',
    'columns.terminalPlan.kind': 'Art',
    'columns.terminalPlan.terminal': 'Klemme',
    'columns.terminalPlan.level': 'Ebene',
    'columns.terminalPlan.type': 'Typ',
    'columns.terminalPlan.externalCable': 'Kabel extern',
    'columns.terminalPlan.externalCore': 'Ader extern',
    'columns.terminalPlan.externalTarget': 'Ziel extern',
    'columns.terminalPlan.bridge': 'Brücke',
    'columns.terminalPlan.internalTarget': 'Ziel intern',
    'columns.terminalPlan.path': 'Seite/Pfad',
    'columns.terminalPlan.remark': 'Bemerkung',

    'columns.cablePlan.cable': 'Kabel',
    'columns.cablePlan.cableType': 'Kabeltyp',
    'columns.cablePlan.position': 'Pos.',
    'columns.cablePlan.core': 'Ader',
    'columns.cablePlan.crossSection': 'Querschnitt',
    'columns.cablePlan.sideA': 'Seite A',
    'columns.cablePlan.sideB': 'Seite B',
    'columns.cablePlan.connectionNumber': 'Leitungsnummer',
    'columns.cablePlan.remark': 'Bemerkung',

    'columns.connectionList.position': 'Pos.',
    'columns.connectionList.number': 'Leitungsnummer',
    'columns.connectionList.from': 'Von',
    'columns.connectionList.to': 'Nach',
    'columns.connectionList.crossSection': 'Querschnitt',
    'columns.connectionList.color': 'Farbe',
    'columns.connectionList.cable': 'Kabel',
    'columns.connectionList.core': 'Ader',
    'columns.connectionList.kind': 'Art',
    'columns.connectionList.fromPath': 'Seite/Pfad von',
    'columns.connectionList.toPath': 'Seite/Pfad nach',

    'groups.terminalStrip': 'Klemmenleiste {designation}',
    'groups.connector': 'Steckverbinder {designation}',
    'groups.cable': 'Kabel {designation}',
    'groups.description': '{title} – {description}',
    'groups.details': '{title} ({details})',
    'groups.length': '{length} m',
    'groups.locations': '{a} → {b}',

    'values.entryKind.terminal': 'Klemme',
    'values.entryKind.pin': 'Pin',
    'values.entryKind.accessory': 'Zubehör: {accessory}',
    'values.accessory.endPlate': 'Endplatte',
    'values.accessory.partitionPlate': 'Trennplatte',
    'values.accessory.endBracket': 'Endwinkel',
    'values.accessory.spacer': 'Leerplatz',
    'values.accessory.groupMarker': 'Gruppenbeschriftung',
    'values.connectionKind.wire': 'Leitung',
    'values.connectionKind.bridge': 'Brücke',

    'remarks.reserve': 'Reserve',
    'remarks.shield': 'Schirm',
    'remarks.shieldNotConnected': 'Schirm (nicht aufgelegt)',

    'warnings.shieldNotConnected': 'Schirm nicht aufgelegt',
    'warnings.coreUsedTwice': 'Ader {core} trägt mehrere Verbindungen',
    'warnings.coreConflict': 'Verbindung {connection} über verschiedene Adern ({cores})',
    'warnings.crossSectionMismatch':
      'Querschnitt der Leitung {connection} weicht von Ader {core} ab',
    'warnings.emptyStrip': 'Leiste ohne Einträge',
    'warnings.emptyCable': 'Kabel ohne Adern',
    'warnings.duplicateDesignation': 'Kennzeichen {designation} mehrfach vergeben',
    'warnings.missingType': 'Klemme {terminal} ohne Klemmentyp',
    'warnings.openEnd': 'Verbindung {connection} mit offenem Ende',
    'warnings.meshWire': 'Leitung auf Seite {page} schließt einen Kreis (nicht in der Liste)',
    'warnings.danglingWire': 'Leitung auf Seite {page} ohne Ziel (Stichleitung)',
    'warnings.unknown': 'Unbekannte Warnung {key}',

    'page.empty': 'Keine Daten für diesen Bericht vorhanden.',
    'page.continued': '{title} (Fortsetzung)',
    'page.warningPrefix': 'Warnung: {text}',
  },
  en: {
    'titles.terminalPlan': 'Terminal diagram',
    'titles.cablePlan': 'Cable diagram',
    'titles.connectionList': 'Connection list',
    'abbreviations.terminalPlan': 'TD',
    'abbreviations.cablePlan': 'CD',
    'abbreviations.connectionList': 'CL',

    'columns.terminalPlan.strip': 'Terminal strip',
    'columns.terminalPlan.position': 'Pos.',
    'columns.terminalPlan.kind': 'Kind',
    'columns.terminalPlan.terminal': 'Terminal',
    'columns.terminalPlan.level': 'Level',
    'columns.terminalPlan.type': 'Type',
    'columns.terminalPlan.externalCable': 'External cable',
    'columns.terminalPlan.externalCore': 'External core',
    'columns.terminalPlan.externalTarget': 'External target',
    'columns.terminalPlan.bridge': 'Bridge',
    'columns.terminalPlan.internalTarget': 'Internal target',
    'columns.terminalPlan.path': 'Page/path',
    'columns.terminalPlan.remark': 'Remark',

    'columns.cablePlan.cable': 'Cable',
    'columns.cablePlan.cableType': 'Cable type',
    'columns.cablePlan.position': 'Pos.',
    'columns.cablePlan.core': 'Core',
    'columns.cablePlan.crossSection': 'Cross-section',
    'columns.cablePlan.sideA': 'Side A',
    'columns.cablePlan.sideB': 'Side B',
    'columns.cablePlan.connectionNumber': 'Wire number',
    'columns.cablePlan.remark': 'Remark',

    'columns.connectionList.position': 'Pos.',
    'columns.connectionList.number': 'Wire number',
    'columns.connectionList.from': 'From',
    'columns.connectionList.to': 'To',
    'columns.connectionList.crossSection': 'Cross-section',
    'columns.connectionList.color': 'Colour',
    'columns.connectionList.cable': 'Cable',
    'columns.connectionList.core': 'Core',
    'columns.connectionList.kind': 'Kind',
    'columns.connectionList.fromPath': 'Page/path from',
    'columns.connectionList.toPath': 'Page/path to',

    'groups.terminalStrip': 'Terminal strip {designation}',
    'groups.connector': 'Connector {designation}',
    'groups.cable': 'Cable {designation}',
    'groups.description': '{title} – {description}',
    'groups.details': '{title} ({details})',
    'groups.length': '{length} m',
    'groups.locations': '{a} → {b}',

    'values.entryKind.terminal': 'Terminal',
    'values.entryKind.pin': 'Pin',
    'values.entryKind.accessory': 'Accessory: {accessory}',
    'values.accessory.endPlate': 'End plate',
    'values.accessory.partitionPlate': 'Partition plate',
    'values.accessory.endBracket': 'End bracket',
    'values.accessory.spacer': 'Spacer',
    'values.accessory.groupMarker': 'Group marker',
    'values.connectionKind.wire': 'Wire',
    'values.connectionKind.bridge': 'Bridge',

    'remarks.reserve': 'Spare',
    'remarks.shield': 'Shield',
    'remarks.shieldNotConnected': 'Shield (not connected)',

    'warnings.shieldNotConnected': 'Shield not connected',
    'warnings.coreUsedTwice': 'Core {core} carries several connections',
    'warnings.coreConflict': 'Connection {connection} runs over different cores ({cores})',
    'warnings.crossSectionMismatch': 'Cross-section of wire {connection} differs from core {core}',
    'warnings.emptyStrip': 'Strip without entries',
    'warnings.emptyCable': 'Cable without cores',
    'warnings.duplicateDesignation': 'Designation {designation} used more than once',
    'warnings.missingType': 'Terminal {terminal} without terminal type',
    'warnings.openEnd': 'Connection {connection} with open end',
    'warnings.meshWire': 'Wire on page {page} closes a loop (not listed)',
    'warnings.danglingWire': 'Wire on page {page} without target (stub)',
    'warnings.unknown': 'Unknown warning {key}',

    'page.empty': 'No data available for this report.',
    'page.continued': '{title} (continued)',
    'page.warningPrefix': 'Warning: {text}',
  },
};

/**
 * Text aus dem Katalog mit `{param}`-Platzhaltern. Fehlt der Schlüssel, wird er selbst zurückgegeben
 * (sichtbar statt still leer); unbekannte Platzhalter bleiben stehen.
 */
export function reportText(
  language: Language,
  key: string,
  params: Readonly<Record<string, string | number>> = {},
): string {
  const template = reportTextCatalog[language][key] ?? key;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
}

/**
 * Text einer Warnzeile. Unbekannte Schlüssel erscheinen als `warnings.unknown` mit dem Schlüssel und den
 * Parametern (nie stille Lücke).
 */
export function formatReportWarning(language: Language, warning: ReportWarning): string {
  if (reportTextCatalog[language][warning.messageKey] !== undefined) {
    return reportText(language, warning.messageKey, warning.params);
  }
  const params = Object.keys(warning.params)
    .sort()
    .map((k) => `${k}=${String(warning.params[k])}`)
    .join(', ');
  const key = params === '' ? warning.messageKey : `${warning.messageKey} (${params})`;
  return reportText(language, 'warnings.unknown', { key });
}
