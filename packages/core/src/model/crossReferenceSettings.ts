import {
  normalizeLanguageSettings,
  normalizeRevisionSettings,
  normalizeRuleCheckSettings,
} from './qualitySettings';
import {
  ContactMirrorModes,
  ContinuationReferenceModes,
  CrossReferenceLimits,
  DefaultCrossReferenceSettings,
  PotentialConnectorReferenceModes,
  type CrossReferenceSettings,
} from '../contracts/crossReference';
import type { ProjectSettings } from '../contracts/document';
import { asRec, bool, checkKeys, int, oneOf } from './primitives';
import { normalizeArticleSettings } from './articleValidate';
import { normalizeReportSettings, normalizeTerminalSettings } from './terminalCableValidate';
import { normalizePlcSettings } from './plcValidate';
import { normalizeCabinetSettings } from './cabinetValidate';

/**
 * `ProjectSettings.crossReferences` (ab Migration 5, ADR 0026).
 *
 * - Schreiben (ChangeSet, Schnappschuss-Integrität): streng über `checkCrossReferenceSettings`.
 * - Laden: ladetolerant über `normalizeCrossReferenceSettings` bzw. `normalizeLoadedSettings`. Fehlende
 *   Felder → Standard, unbekannte Aufzählungswerte und ungültige Werte → Standard, unbekannte Felder werden
 *   entfernt; jede Abweichung erscheint in `warnings` (der Aufrufer protokolliert sie). Andere
 *   Einstellungsgruppen bleiben streng (ADR 0010).
 */

const Keys = [
  'contactMirror',
  'contactMirrorConnectionNames',
  'contactMirrorFreeContacts',
  'showMainOnSecondary',
  'continuations',
  'potentialConnectors',
  'maxTargetsPerText',
] as const satisfies readonly (keyof CrossReferenceSettings)[];

/** Strenge Prüfung (Schreiben). Wirft `ValidationFailure`. */
export function checkCrossReferenceSettings(value: unknown, field = 'crossReferences'): void {
  const r = asRec(value, field);
  checkKeys(r, Keys, field);
  oneOf(r['contactMirror'], ContactMirrorModes, `${field}.contactMirror`);
  bool(r['contactMirrorConnectionNames'], `${field}.contactMirrorConnectionNames`);
  bool(r['contactMirrorFreeContacts'], `${field}.contactMirrorFreeContacts`);
  bool(r['showMainOnSecondary'], `${field}.showMainOnSecondary`);
  oneOf(r['continuations'], ContinuationReferenceModes, `${field}.continuations`);
  oneOf(r['potentialConnectors'], PotentialConnectorReferenceModes, `${field}.potentialConnectors`);
  int(
    r['maxTargetsPerText'],
    `${field}.maxTargetsPerText`,
    CrossReferenceLimits.maxTargetsPerTextMin,
    CrossReferenceLimits.maxTargetsPerTextMax,
  );
}

/** Ergebnis einer ladetoleranten Normalisierung. `warnings`: Pfade mit Grund, z. B. `settings.crossReferences.contactMirror: invalid`. */
export interface NormalizedSettings<T> {
  readonly value: T;
  readonly warnings: readonly string[];
}

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isOneOf<T extends string>(v: unknown, allowed: readonly T[]): v is T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v);
}

/**
 * Ladetolerante Normalisierung von `crossReferences`. Gibt immer gültige Einstellungen zurück
 * (neues Objekt, Eingabe bleibt unverändert). Gleiche Eingabe → gleiches Ergebnis.
 */
export function normalizeCrossReferenceSettings(
  value: unknown,
  field = 'crossReferences',
): NormalizedSettings<CrossReferenceSettings> {
  const d = DefaultCrossReferenceSettings;
  if (!isRecord(value)) {
    return {
      value: { ...d },
      warnings: [`${field}: ${value === undefined ? 'missing' : 'invalid'}`],
    };
  }
  const warnings: string[] = [];
  for (const k of Object.keys(value).sort()) {
    if (!(Keys as readonly string[]).includes(k)) warnings.push(`${field}.${k}: unknownField`);
  }
  function pick<T>(key: (typeof Keys)[number], valid: (v: unknown) => v is T, fallback: T): T {
    const v = value as Readonly<Record<string, unknown>>;
    const raw = v[key];
    if (raw === undefined) {
      warnings.push(`${field}.${key}: missing`);
      return fallback;
    }
    if (!valid(raw)) {
      warnings.push(`${field}.${key}: invalid`);
      return fallback;
    }
    return raw;
  }
  const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
  const isTargets = (v: unknown): v is number =>
    typeof v === 'number' &&
    Number.isSafeInteger(v) &&
    v >= CrossReferenceLimits.maxTargetsPerTextMin &&
    v <= CrossReferenceLimits.maxTargetsPerTextMax;
  const result: CrossReferenceSettings = {
    contactMirror: pick(
      'contactMirror',
      (v): v is CrossReferenceSettings['contactMirror'] => isOneOf(v, ContactMirrorModes),
      d.contactMirror,
    ),
    contactMirrorConnectionNames: pick(
      'contactMirrorConnectionNames',
      isBool,
      d.contactMirrorConnectionNames,
    ),
    contactMirrorFreeContacts: pick(
      'contactMirrorFreeContacts',
      isBool,
      d.contactMirrorFreeContacts,
    ),
    showMainOnSecondary: pick('showMainOnSecondary', isBool, d.showMainOnSecondary),
    continuations: pick(
      'continuations',
      (v): v is CrossReferenceSettings['continuations'] => isOneOf(v, ContinuationReferenceModes),
      d.continuations,
    ),
    potentialConnectors: pick(
      'potentialConnectors',
      (v): v is CrossReferenceSettings['potentialConnectors'] =>
        isOneOf(v, PotentialConnectorReferenceModes),
      d.potentialConnectors,
    ),
    maxTargetsPerText: pick('maxTargetsPerText', isTargets, d.maxTargetsPerText),
  };
  return { value: result, warnings };
}

/**
 * Ladetolerante Normalisierung der gelesenen Projekteinstellungen: die Gruppen `crossReferences` (M4),
 * `terminals` und `reports` (M5, ADR 0031), `articles` (M6, ADR 0038) `plc` (M7, ADR 0044) `cabinet` (M8, ADR 0050) sowie `ruleCheck`, `revisions` und `languages` (M10, ADR 0064), je Feld, werden ergänzt bzw. bereinigt, alles andere bleibt
 * unverändert (und wird danach streng geprüft). Kein Objekt → unverändert zurück (die strenge Prüfung
 * meldet den Fehler).
 */
export function normalizeLoadedSettings(raw: unknown): NormalizedSettings<ProjectSettings> {
  if (!isRecord(raw)) return { value: raw as ProjectSettings, warnings: [] };
  const x = normalizeCrossReferenceSettings(raw['crossReferences'], 'settings.crossReferences');
  const t = normalizeTerminalSettings(raw['terminals'], 'settings.terminals');
  const r = normalizeReportSettings(raw['reports'], 'settings.reports');
  const a = normalizeArticleSettings(raw['articles'], 'settings.articles');
  const p = normalizePlcSettings(raw['plc'], 'settings.plc');
  const c = normalizeCabinetSettings(raw['cabinet'], 'settings.cabinet');
  const q = normalizeRuleCheckSettings(raw['ruleCheck'], 'settings.ruleCheck');
  const v = normalizeRevisionSettings(raw['revisions'], 'settings.revisions');
  const l = normalizeLanguageSettings(raw['languages'], 'settings.languages');
  const warnings = [
    ...x.warnings,
    ...t.warnings,
    ...r.warnings,
    ...a.warnings,
    ...p.warnings,
    ...c.warnings,
    ...q.warnings,
    ...v.warnings,
    ...l.warnings,
  ];
  if (warnings.length === 0) return { value: raw as unknown as ProjectSettings, warnings: [] };
  return {
    value: {
      ...(raw as unknown as ProjectSettings),
      crossReferences:
        x.warnings.length === 0 ? (raw['crossReferences'] as CrossReferenceSettings) : x.value,
      terminals:
        t.warnings.length === 0 ? (raw['terminals'] as ProjectSettings['terminals']) : t.value,
      reports: r.warnings.length === 0 ? (raw['reports'] as ProjectSettings['reports']) : r.value,
      articles:
        a.warnings.length === 0 ? (raw['articles'] as ProjectSettings['articles']) : a.value,
      plc: p.warnings.length === 0 ? (raw['plc'] as ProjectSettings['plc']) : p.value,
      cabinet: c.warnings.length === 0 ? (raw['cabinet'] as ProjectSettings['cabinet']) : c.value,
      ruleCheck:
        q.warnings.length === 0 ? (raw['ruleCheck'] as ProjectSettings['ruleCheck']) : q.value,
      revisions:
        v.warnings.length === 0 ? (raw['revisions'] as ProjectSettings['revisions']) : v.value,
      languages:
        l.warnings.length === 0 ? (raw['languages'] as ProjectSettings['languages']) : l.value,
    },
    warnings,
  };
}

/**
 * Ladetolerante Vorlagenreferenz der Berichtseinstellungen (ADR 0010 Nachtrag, ADR 0023: Verschärfungen
 * beim Laden nur ladetolerant): verweist `reports.templateId` auf eine Rahmenvorlage, die es in der Datei
 * nicht gibt, wird der Verweis mit Warnung auf `null` gesetzt (Standardvorlage). Beim Schreiben bleibt die
 * Referenz streng geprüft (ChangeSet und Schnappschuss-Integrität). Andere Verweise bleiben unverändert.
 */
export function normalizeLoadedTemplateReferences(
  settings: ProjectSettings,
  hasTemplate: (id: string) => boolean,
): NormalizedSettings<ProjectSettings> {
  const reports = (settings as Partial<ProjectSettings>).reports;
  if (reports === undefined || !isRecord(reports)) return { value: settings, warnings: [] };
  const id = reports.templateId;
  if (typeof id !== 'string' || hasTemplate(id)) return { value: settings, warnings: [] };
  return {
    value: { ...settings, reports: { ...reports, templateId: null } },
    warnings: ['settings.reports.templateId: unknownReference'],
  };
}
