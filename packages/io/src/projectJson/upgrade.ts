/**
 * Umsetzschritte für rohes JSON (Contract `UpgradeProjectContent`, ADR 0064), für JSON-Ordner und abgelegte Stände:
 * je Migration ab 10 ein Schritt n → n + 1, eingefroren wie die Migration (bewusst ohne Standardwerte aus core).
 * `raw` hat die Form eines Schnappschusses: `settings` und je Entitätsart eine Liste. Die Eingabe bleibt
 * unverändert; die Prüfung durch core folgt danach.
 */
import {
  OldestProjectJsonDocumentVersion,
  ProjectJsonDocumentVersion,
  ecadError,
  err,
  ok,
  type AllowedMissingFiles,
  type UpgradeProjectContent,
} from '@ecad/core';

type Raw = Readonly<Record<string, unknown>>;

interface Step {
  /** Listen, die dieser Schritt neu einführt. */
  readonly lists: readonly string[];
  /** Einstellungsgruppen, die dieser Schritt neu einführt, mit ihren Werten. */
  readonly settings: () => Raw;
  /** Felder, die dieser Schritt in einer vorhandenen Einstellungsgruppe ergänzt: Gruppe → Feld → Wert. */
  readonly settingFields?: () => Readonly<Record<string, Raw>>;
}

/** Schlüssel = Ausgangsstand. */
const Steps: Readonly<Record<number, Step>> = {
  9: {
    lists: ['customRules', 'ruleExceptions', 'revisions', 'translations'],
    settings: () => ({
      ruleCheck: { rules: {}, minTextHeight: 250 },
      revisions: { labelScheme: 'letters', requireCheck: false },
      languages: { source: 'de', targets: [] },
    }),
  },
  // M11 (ADR 0070): keine neuen Listen oder Einstellungen, nur neue Werte in vorhandenen Feldern.
  10: { lists: [], settings: () => ({}) },
  // M14 (ADR 0090): eine Einstellung in einer vorhandenen Gruppe; Artikel bleiben, wie sie sind.
  11: {
    lists: [],
    settings: () => ({}),
    settingFields: () => ({ crossReferences: { contactMirrorFreeContacts: false } }),
  },
  // M15 (ADR 0095): Bilder sind neue Werte in vorhandenen Listen, kein Umbau.
  12: { lists: [], settings: () => ({}) },
};

const invalid = (reason: string, detail: string) =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

const isObject = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Ergänzt Felder in vorhandenen Gruppen. `null`: ein Feld ist schon da (Inhalt eines neueren Stands). Fehlt die Gruppe
 * oder hat sie die falsche Form, bleibt sie so; die Prüfung durch core meldet das.
 */
function withFields(settings: Raw, fields: Readonly<Record<string, Raw>>): Raw | null {
  const out: Record<string, unknown> = { ...settings };
  for (const [group, added] of Object.entries(fields)) {
    const current = settings[group];
    if (!isObject(current)) continue;
    if (Object.keys(added).some((k) => k in current)) return null;
    out[group] = { ...current, ...added };
  }
  return out;
}

export const upgradeProjectContent: UpgradeProjectContent = (documentVersion, raw) => {
  if (!Number.isInteger(documentVersion)) {
    return invalid('jsonInvalid', 'documentVersion is not an integer');
  }
  if (documentVersion < OldestProjectJsonDocumentVersion) {
    return invalid('jsonTooOld', 'documentVersion is older than the oldest readable one');
  }
  if (documentVersion > ProjectJsonDocumentVersion) {
    return invalid('jsonTooNew', 'documentVersion is newer');
  }
  let current: Raw = raw;
  for (let version = documentVersion; version < ProjectJsonDocumentVersion; version++) {
    const step = Steps[version];
    if (step === undefined) return invalid('jsonTooOld', `no upgrade step from ${String(version)}`);
    const settings = current['settings'];
    if (!isObject(settings)) {
      return invalid('jsonInvalid', 'settings have the wrong form');
    }
    const added = step.settings();
    // Ein alter Stand kann die neuen Teile nicht enthalten; vorhandene würden sonst überschrieben.
    const unexpected =
      Object.keys(added).some((k) => k in settings) ||
      step.lists.some((k) => {
        const list = current[k];
        return list !== undefined && !(Array.isArray(list) && list.length === 0);
      });
    const extended = withFields(settings, step.settingFields?.() ?? {});
    if (unexpected || extended === null) {
      return invalid('jsonInvalid', `content of a newer version in version ${String(version)}`);
    }
    current = {
      ...current,
      settings: { ...extended, ...added },
      ...Object.fromEntries(step.lists.map((k) => [k, []])),
    };
  }
  return ok(current);
};

/** Dateien unter `data/`, die in einem Ordner dieses Stands fehlen dürfen. */
export const allowedMissingFiles: AllowedMissingFiles = (documentVersion) =>
  Object.entries(Steps)
    .filter(([from]) => Number(from) >= documentVersion)
    .flatMap(([, step]) => step.lists.map((k) => `data/${k}.json`));
