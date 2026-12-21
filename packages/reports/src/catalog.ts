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
    'titles.billOfMaterials': 'Stückliste',
    'titles.deviceList': 'Betriebsmittelliste',
    'titles.tableOfContents': 'Inhaltsverzeichnis',
    'titles.coverSheet': 'Deckblatt',
    'abbreviations.billOfMaterials': 'STL',
    'abbreviations.deviceList': 'BML',
    'abbreviations.tableOfContents': 'IHV',
    'abbreviations.coverSheet': 'DB',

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

    'columns.billOfMaterials.group': 'Gruppe',
    'columns.billOfMaterials.position': 'Pos.',
    'columns.billOfMaterials.quantity': 'Menge',
    'columns.billOfMaterials.unit': 'Einheit',
    'columns.billOfMaterials.manufacturer': 'Hersteller',
    'columns.billOfMaterials.orderNumber': 'Bestellnummer',
    'columns.billOfMaterials.typeDesignation': 'Typ',
    'columns.billOfMaterials.description': 'Bezeichnung',
    'columns.billOfMaterials.category': 'Warengruppe',
    'columns.billOfMaterials.eclass': 'ECLASS',
    'columns.billOfMaterials.unitPrice': 'Einzelpreis',
    'columns.billOfMaterials.totalPrice': 'Gesamtpreis',
    'columns.billOfMaterials.devices': 'Betriebsmittel',

    'columns.deviceList.location': 'Ort',
    'columns.deviceList.designation': 'Kennzeichen',
    'columns.deviceList.description': 'Funktionstext',
    'columns.deviceList.function': 'Funktion',
    'columns.deviceList.articles': 'Artikel',
    'columns.deviceList.manufacturer': 'Hersteller',
    'columns.deviceList.path': 'Seite/Pfad',
    'columns.deviceList.technicalData': 'Technische Daten',
    'columns.deviceList.remark': 'Bemerkung',

    'columns.tableOfContents.sheet': 'Blatt',
    'columns.tableOfContents.page': 'Seite',
    'columns.tableOfContents.title': 'Titel',
    'columns.tableOfContents.kind': 'Art',
    'columns.tableOfContents.function': 'Funktion',
    'columns.tableOfContents.location': 'Ort',

    'columns.coverSheet.label': 'Beschriftung',
    'columns.coverSheet.value': 'Wert',

    'groups.terminalStrip': 'Klemmenleiste {designation}',
    'groups.connector': 'Steckverbinder {designation}',
    'groups.cable': 'Kabel {designation}',
    'groups.description': '{title} – {description}',
    'groups.details': '{title} ({details})',
    'groups.length': '{length} m',
    'groups.locations': '{a} – {b}',
    'sums.group': 'Summe',
    'sums.total': 'Gesamt',
    'sums.groupCurrency': 'Summe {currency}',
    'sums.totalCurrency': 'Gesamt {currency}',
    'groups.noGroup': 'Ohne Zuordnung',
    'groups.hints': 'Hinweise',

    'cover.customer': 'Kunde',
    'cover.plant': 'Anlage',
    'cover.drawnBy': 'Erstellt von',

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
    'values.unit.piece': 'Stk',
    'values.unit.meter': 'm',
    'values.pageKind.schematic': 'Schaltplan',
    'values.pageKind.cover': 'Deckblatt',
    'values.pageKind.overview': 'Übersicht',
    'values.pageKind.report': 'Bericht',
    'values.entryKind.device': 'Betriebsmittel',
    'values.entryKind.terminalStrip': 'Klemmenleiste',
    'values.entryKind.connector': 'Steckverbinder',
    'values.entryKind.cable': 'Kabel',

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
    'warnings.accessoryMissing': 'Zubehör {accessory} von Artikel {article} fehlt im Projekt',
    'warnings.cableLengthMissing': 'Kabellänge fehlt ({cable})',
    'warnings.deviceWithoutArticle': 'Betriebsmittel {device} ohne Artikel',
    'warnings.endPlateWithoutType': 'Endplatte in Leiste {strip} ohne Klemmentyp davor',
    'warnings.mixedCurrencies': 'Mehrere Währungen: Summen je Währung',
    'warnings.lineTotalTooLarge':
      'Gesamtpreis für {manufacturer} {orderNumber} zu groß: nicht in den Summen enthalten',
    'warnings.totalTooLarge': 'Summe {currency} zu groß und nicht ausgewiesen',
    'warnings.deviceWithoutDesignation': 'Betriebsmittel ohne Kennzeichen',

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
    'titles.billOfMaterials': 'Bill of materials',
    'titles.deviceList': 'Device list',
    'titles.tableOfContents': 'Table of contents',
    'titles.coverSheet': 'Cover sheet',
    'abbreviations.billOfMaterials': 'BOM',
    'abbreviations.deviceList': 'DL',
    'abbreviations.tableOfContents': 'TOC',
    'abbreviations.coverSheet': 'CS',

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

    'columns.billOfMaterials.group': 'Group',
    'columns.billOfMaterials.position': 'Pos.',
    'columns.billOfMaterials.quantity': 'Quantity',
    'columns.billOfMaterials.unit': 'Unit',
    'columns.billOfMaterials.manufacturer': 'Manufacturer',
    'columns.billOfMaterials.orderNumber': 'Order number',
    'columns.billOfMaterials.typeDesignation': 'Type',
    'columns.billOfMaterials.description': 'Description',
    'columns.billOfMaterials.category': 'Category',
    'columns.billOfMaterials.eclass': 'ECLASS',
    'columns.billOfMaterials.unitPrice': 'Unit price',
    'columns.billOfMaterials.totalPrice': 'Total price',
    'columns.billOfMaterials.devices': 'Devices',

    'columns.deviceList.location': 'Location',
    'columns.deviceList.designation': 'Designation',
    'columns.deviceList.description': 'Description',
    'columns.deviceList.function': 'Function',
    'columns.deviceList.articles': 'Articles',
    'columns.deviceList.manufacturer': 'Manufacturer',
    'columns.deviceList.path': 'Page/path',
    'columns.deviceList.technicalData': 'Technical data',
    'columns.deviceList.remark': 'Remark',

    'columns.tableOfContents.sheet': 'Sheet',
    'columns.tableOfContents.page': 'Page',
    'columns.tableOfContents.title': 'Title',
    'columns.tableOfContents.kind': 'Kind',
    'columns.tableOfContents.function': 'Function',
    'columns.tableOfContents.location': 'Location',

    'columns.coverSheet.label': 'Label',
    'columns.coverSheet.value': 'Value',

    'groups.terminalStrip': 'Terminal strip {designation}',
    'groups.connector': 'Connector {designation}',
    'groups.cable': 'Cable {designation}',
    'groups.description': '{title} – {description}',
    'groups.details': '{title} ({details})',
    'groups.length': '{length} m',
    'groups.locations': '{a} – {b}',
    'sums.group': 'Sum',
    'sums.total': 'Total',
    'sums.groupCurrency': 'Sum {currency}',
    'sums.totalCurrency': 'Total {currency}',
    'groups.noGroup': 'Unassigned',
    'groups.hints': 'Notes',

    'cover.customer': 'Customer',
    'cover.plant': 'Plant',
    'cover.drawnBy': 'Drawn by',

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
    'values.unit.piece': 'pcs',
    'values.unit.meter': 'm',
    'values.pageKind.schematic': 'Schematic',
    'values.pageKind.cover': 'Cover',
    'values.pageKind.overview': 'Overview',
    'values.pageKind.report': 'Report',
    'values.entryKind.device': 'Device',
    'values.entryKind.terminalStrip': 'Terminal strip',
    'values.entryKind.connector': 'Connector',
    'values.entryKind.cable': 'Cable',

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
    'warnings.accessoryMissing': 'Accessory {accessory} of article {article} missing in project',
    'warnings.cableLengthMissing': 'Cable length missing ({cable})',
    'warnings.deviceWithoutArticle': 'Device {device} without article',
    'warnings.endPlateWithoutType': 'End plate in strip {strip} without preceding terminal type',
    'warnings.mixedCurrencies': 'Several currencies: sums per currency',
    'warnings.lineTotalTooLarge':
      'Total price of {manufacturer} {orderNumber} too large: not included in the sums',
    'warnings.totalTooLarge': 'Sum in {currency} too large and not shown',
    'warnings.deviceWithoutDesignation': 'Device without designation',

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
