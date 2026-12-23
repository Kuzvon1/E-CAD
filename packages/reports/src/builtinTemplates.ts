import type {
  AnyReportKind,
  CoverSheetLayout,
  GetBuiltinReportTemplate,
  Language,
  ReportTemplateBody,
  ReportTemplateColumn,
} from '@ecad/core';
import { reportText } from './catalog';
import { reportColumnKeysOf } from './templateTypes';

/** Spalten, die die Standardvorlage der Stückliste ausblendet (Roadmap: ohne Warengruppe und ECLASS). */
const hiddenByDefault: Readonly<Record<AnyReportKind, readonly string[]>> = {
  terminalPlan: [],
  cablePlan: [],
  connectionList: [],
  // `group` erscheint erst bei Gruppierung (Stückliste, Phase b schaltet sie je `BomOptions.grouping`).
  billOfMaterials: ['group', 'category', 'eclass'],
  deviceList: [],
  tableOfContents: [],
  coverSheet: [],
  plcAssignmentList: [],
  plcAddressOverview: [],
  busNodeList: [],
  cabinetWiringList: [],
  cabinetLabelList: [],
  cabinetDuctList: [],
  revisionList: [],
  revisionComparison: [],
};

/** Je Seite eine Gruppe: Klemmenplan (Leiste), Kabelplan (Kabel), SPS-Belegung (Baugruppe), Schrank (M8). */
const newPagePerGroup: Readonly<Record<AnyReportKind, boolean>> = {
  terminalPlan: true,
  cablePlan: true,
  connectionList: false,
  billOfMaterials: false,
  deviceList: false,
  tableOfContents: false,
  coverSheet: false,
  plcAssignmentList: true,
  plcAddressOverview: false,
  busNodeList: false,
  cabinetWiringList: true,
  cabinetLabelList: true,
  cabinetDuctList: true,
  revisionList: false,
  revisionComparison: false,
};

function coverSheetLayout(language: Language): CoverSheetLayout {
  return {
    topPermille: 250,
    fields: [
      { source: 'project.name', label: '', emphasis: 'title' },
      { source: 'project.description', label: '', emphasis: 'normal' },
      {
        source: 'project.property.customer',
        label: reportText(language, 'cover.customer'),
        emphasis: 'normal',
      },
      {
        source: 'project.property.plant',
        label: reportText(language, 'cover.plant'),
        emphasis: 'normal',
      },
      {
        source: 'project.property.drawnBy',
        label: reportText(language, 'cover.drawnBy'),
        emphasis: 'normal',
      },
    ],
  };
}

/**
 * Mitgelieferte Standardvorlage je Art (`templateId = null`, deutsches Layout). Für die M5-Arten ist das
 * Ergebnis von `applyReportTemplate` gleich der Eingabe (M5-Golden bleiben bytegleich).
 * - Stückliste: ohne Warengruppe/ECLASS, Summe der Gesamtpreise, Zubehör eingerechnet.
 * - Betriebsmittelliste: nach Ort gruppiert.
 * - Deckblatt: Projektname groß, Beschreibung, Projekteigenschaften `customer`, `plant`, `drawnBy`
 *   (Felder ohne Wert lässt der Deckblatt-Aufbau weg, Phase b).
 * `language` bestimmt die Beschriftungen des Deckblatts; Spaltenköpfe ('' ) kommen aus dem Katalog der
 * Berichtssprache.
 */
export const getBuiltinReportTemplate: GetBuiltinReportTemplate = (
  kind: AnyReportKind,
  language: Language,
): ReportTemplateBody => {
  const hidden = hiddenByDefault[kind];
  const columns: ReportTemplateColumn[] = reportColumnKeysOf(kind).map((key) => ({
    key,
    visible: !hidden.includes(key),
    width: null,
    header: '',
  }));
  return {
    reportKind: kind,
    columns,
    sort: [],
    groupBy: kind === 'deviceList' ? 'location' : null,
    filters: [],
    sums: kind === 'billOfMaterials' ? ['totalPrice'] : [],
    newPagePerGroup: newPagePerGroup[kind],
    options: kind === 'billOfMaterials' ? { includeAccessories: true } : {},
    coverSheet: kind === 'coverSheet' ? coverSheetLayout(language) : null,
  };
};
