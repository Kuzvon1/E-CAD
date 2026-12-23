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
};

const invalid = (reason: string, detail: string) =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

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
    if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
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
    if (unexpected) {
      return invalid('jsonInvalid', `content of a newer version in version ${String(version)}`);
    }
    current = {
      ...current,
      settings: { ...settings, ...added },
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
