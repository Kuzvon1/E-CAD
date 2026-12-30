import type {
  RuleCategory,
  RuleCode,
  RuleDefinition,
  RuleDefinitionTable,
  RuleSeverity,
} from '../contracts/ruleCheck';

/**
 * Definitionen der Basisregeln (ADR 0022). Einstufung durch den standards-expert:
 * - `error` nur, wo der Befund eindeutig falsch ist (offenes Leitungsende, Kurzschluss zwischen zwei
 *   direkt festgelegten Potenzialen).
 * - `warning` für mehrdeutige Darstellung oder wahrscheinliche Versehen (offener Anschluss,
 *   Überdeckung, Doppel-BMK …).
 * - `info` für Hinweise ohne Fehlercharakter (schräge Segmente, Anschluss neben Raster,
 *   zusammengeführte Potenziale – z. B. Sternpunkt hinter verriegelten Stern-/Dreieckschützen).
 * `wire.notOrthogonal` und `connection.offGrid` sind standardmäßig aus (Zeichenstil, kein Fehler).
 * `device.secondaryWithoutMain` (M4) ist `info`: Kontakte ohne Spule zeigen keinen Querverweis.
 *
 * M5 (ADR 0028/0029): Klemmenregeln (Kategorie `terminal`) sind Hinweise – lose oder nicht gezeichnete
 * Klemmen sind elektrisch richtig, nur die Leistendokumentation ist lückenhaft. Bei Kabeln sind
 * Doppelbelegung, Aderwechsel innerhalb einer Verbindung und abweichender Querschnitt Warnungen
 * (wahrscheinliches Versehen, welcher Wert stimmt, entscheidet der Anwender); abweichende Farbe ist ein
 * Hinweis. Kein `error`: nichts davon ist ohne Kenntnis der Anlage eindeutig falsch.
 *
 * M7 (ADR 0041): Nur die doppelte Adresse ist eindeutig falsch (`error`). Die Gerätesuche kann in
 * Sonderschaltungen irren, darum höchstens `warning`.
 *
 * Kategorien: Knoten- und Leitungsnummern-Regeln gehören zur Kategorie `wire`, Unterbrechungsstellen
 * und Potenzialdefinitionen zu `net`.
 *
 * M8 (ADR 0048): Nur Überdeckung und Überstand über die Fläche sind eindeutig falsch (`error`). Beruht eine
 * Überdeckung auf einem Ersatzmaß, meldet der Befund selbst nur `warning`.
 */
const def = (
  code: RuleCode,
  category: RuleCategory,
  defaultSeverity: RuleSeverity,
  enabledByDefault = true,
): RuleDefinition => Object.freeze({ code, category, defaultSeverity, enabledByDefault });

export const RuleDefinitions: RuleDefinitionTable = Object.freeze({
  'connection.open': def('connection.open', 'connection', 'warning'),
  'connection.offGrid': def('connection.offGrid', 'connection', 'info', false),
  'wire.openEnd': def('wire.openEnd', 'wire', 'error'),
  'wire.crossesAnchor': def('wire.crossesAnchor', 'wire', 'warning'),
  'wire.overlap': def('wire.overlap', 'wire', 'warning'),
  'wire.notOrthogonal': def('wire.notOrthogonal', 'wire', 'info', false),
  'junction.crossWithoutDot': def('junction.crossWithoutDot', 'wire', 'warning'),
  'net.shortCircuit': def('net.shortCircuit', 'net', 'error'),
  'net.potentialsMerged': def('net.potentialsMerged', 'net', 'info'),
  'net.withoutPins': def('net.withoutPins', 'net', 'warning'),
  'continuation.unpaired': def('continuation.unpaired', 'net', 'warning'),
  'potential.unused': def('potential.unused', 'net', 'warning'),
  'device.duplicateProductCode': def('device.duplicateProductCode', 'device', 'warning'),
  'device.missingDesignation': def('device.missingDesignation', 'device', 'warning'),
  'device.duplicateConnectionName': def('device.duplicateConnectionName', 'device', 'warning'),
  'wireNumber.inconsistent': def('wireNumber.inconsistent', 'wire', 'warning'),
  'wireNumber.duplicate': def('wireNumber.duplicate', 'wire', 'warning'),
  // M4: Hinweis, kein Fehler – fehlende Hauptdarstellung kann gewollt sein (z. B. Spule noch nicht
  // gezeichnet oder auf einem anderen Teilprojekt).
  'device.secondaryWithoutMain': def('device.secondaryWithoutMain', 'device', 'info'),
  'terminal.notInStrip': def('terminal.notInStrip', 'terminal', 'info'),
  'terminal.withoutRepresentation': def('terminal.withoutRepresentation', 'terminal', 'info'),
  'cable.coreUsedTwice': def('cable.coreUsedTwice', 'cable', 'warning'),
  'cable.coreConflict': def('cable.coreConflict', 'cable', 'warning'),
  'cable.crossSectionMismatch': def('cable.crossSectionMismatch', 'cable', 'warning'),
  'cable.colorMismatch': def('cable.colorMismatch', 'cable', 'info'),
  // M6 (ADR 0035): Artikelregeln betreffen die Stückliste, nicht die Schaltung. Nur Hinweise, außer fehlendem
  // Zubehör: dort fehlt sicher ein Eintrag, den die Artikeldaten selbst verlangen (Warnung).
  'article.deviceWithoutArticle': def('article.deviceWithoutArticle', 'article', 'info'),
  'article.accessoryMissing': def('article.accessoryMissing', 'article', 'warning'),
  'article.cableLengthMissing': def('article.cableLengthMissing', 'article', 'info'),
  'article.endPlateWithoutArticle': def('article.endPlateWithoutArticle', 'article', 'info'),
  'article.unusedProjectArticle': def('article.unusedProjectArticle', 'article', 'info'),
  'article.cabinetMaterialWithoutArticle': def(
    'article.cabinetMaterialWithoutArticle',
    'article',
    'info',
  ),
  'article.cabinetMaterialAmbiguous': def('article.cabinetMaterialAmbiguous', 'article', 'warning'),
  // M14 (ADR 0091): Zeichnung und Artikel widersprechen sich; welche Seite stimmt, entscheidet der Anwender. Fehlende
  // Angaben sind bei älteren Artikeln der Normalfall und deshalb ab Werk aus.
  'article.contactsExceeded': def('article.contactsExceeded', 'article', 'warning'),
  'article.connectionNameUnknown': def('article.connectionNameUnknown', 'article', 'warning'),
  'article.contactKindMismatch': def('article.contactKindMismatch', 'article', 'warning'),
  'article.duplicateConnectionName': def('article.duplicateConnectionName', 'article', 'warning'),
  'article.withoutFunctions': def('article.withoutFunctions', 'article', 'info', false),
  'plc.duplicateAddress': def('plc.duplicateAddress', 'plc', 'error'),
  'plc.channelUsedTwice': def('plc.channelUsedTwice', 'plc', 'warning'),
  'plc.typeMismatch': def('plc.typeMismatch', 'plc', 'warning'),
  'plc.voltageMismatch': def('plc.voltageMismatch', 'plc', 'warning'),
  'plc.channelWithoutAddress': def('plc.channelWithoutAddress', 'plc', 'warning'),
  'plc.channelWithoutDevice': def('plc.channelWithoutDevice', 'plc', 'info'),
  'plc.symbolNotAssigned': def('plc.symbolNotAssigned', 'plc', 'info'),
  'plc.duplicateSlot': def('plc.duplicateSlot', 'plc', 'warning'),
  'plc.duplicateNodeAddress': def('plc.duplicateNodeAddress', 'plc', 'warning'),
  'cabinet.overlap': def('cabinet.overlap', 'cabinet', 'error'),
  'cabinet.outsideSurface': def('cabinet.outsideSurface', 'cabinet', 'error'),
  'cabinet.beyondRail': def('cabinet.beyondRail', 'cabinet', 'warning'),
  'cabinet.clearance': def('cabinet.clearance', 'cabinet', 'warning'),
  'cabinet.depthExceeded': def('cabinet.depthExceeded', 'cabinet', 'warning'),
  'cabinet.sizeMissing': def('cabinet.sizeMissing', 'cabinet', 'warning'),
  'cabinet.notPlaced': def('cabinet.notPlaced', 'cabinet', 'info'),
  'cabinet.locationMismatch': def('cabinet.locationMismatch', 'cabinet', 'warning'),
  'cabinet.ductOverlap': def('cabinet.ductOverlap', 'cabinet', 'warning'),
  'cabinet.plcSlotOrder': def('cabinet.plcSlotOrder', 'cabinet', 'info'),
  'cabinet.ductOverfilled': def('cabinet.ductOverfilled', 'cabinet', 'warning'),
  // M10 (ADR 0058). Rein stilistische Regeln sind ab Werk aus, damit alte Projekte nicht überflutet werden.
  'device.coilWithoutContacts': def('device.coilWithoutContacts', 'device', 'info'),
  'device.motorWithoutOverload': def('device.motorWithoutOverload', 'device', 'info'),
  'page.symbolOverlap': def('page.symbolOverlap', 'page', 'warning'),
  'page.objectOutsideSheet': def('page.objectOutsideSheet', 'page', 'warning'),
  'page.empty': def('page.empty', 'page', 'info'),
  'page.titleMissing': def('page.titleMissing', 'page', 'info'),
  'wire.crossSectionMissing': def('wire.crossSectionMissing', 'wire', 'info', false),
  'wire.numberMissing': def('wire.numberMissing', 'wire', 'info', false),
  'potential.voltageMissing': def('potential.voltageMissing', 'net', 'info'),
  'page.translationMissing': def('page.translationMissing', 'page', 'info'),
  // Norm-Regeln: in eigenen Worten und vereinfacht, nie `error`.
  'norm.protectiveConductorColor': def('norm.protectiveConductorColor', 'norm', 'warning'),
  'norm.greenYellowMisused': def('norm.greenYellowMisused', 'norm', 'warning'),
  'norm.neutralConductorColor': def('norm.neutralConductorColor', 'norm', 'info'),
  'norm.protectiveConductorSwitched': def('norm.protectiveConductorSwitched', 'norm', 'warning'),
  'norm.protectiveTerminalMismatch': def('norm.protectiveTerminalMismatch', 'norm', 'warning'),
  'norm.protectiveCoreMismatch': def('norm.protectiveCoreMismatch', 'norm', 'warning'),
  'norm.mixedVoltageInCable': def('norm.mixedVoltageInCable', 'norm', 'info'),
  'norm.letterCode': def('norm.letterCode', 'norm', 'info', false),
  'norm.textHeight': def('norm.textHeight', 'norm', 'info'),
  // Platzhalter für die Tabelle: Schwere und Schalter gelten je eigener Regel.
  'custom.rule': def('custom.rule', 'custom', 'warning'),
});
