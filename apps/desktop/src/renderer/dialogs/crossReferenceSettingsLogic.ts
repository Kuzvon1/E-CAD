import {
  ContactMirrorModes,
  ContinuationReferenceModes,
  CrossReferenceLimits,
  DefaultCrossReferenceSettings,
  PotentialConnectorReferenceModes,
  type CrossReferenceSettings,
} from '@ecad/core/contracts';

/** Eingabestand des Abschnitts „Querverweise“ (Höchstzahl als Text, solange getippt wird). */
export interface CrossReferenceSettingsDraft {
  readonly settings: CrossReferenceSettings;
  readonly maxTargetsText: string;
}

export function draftOf(settings: CrossReferenceSettings | undefined): CrossReferenceSettingsDraft {
  const value = settings ?? DefaultCrossReferenceSettings;
  return { settings: value, maxTargetsText: String(value.maxTargetsPerText) };
}

/** Höchstzahl Ziele je Text: ganze Zahl im Bereich der Grenzen, sonst `null`. */
export function parseMaxTargets(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n >= CrossReferenceLimits.maxTargetsPerTextMin &&
    n <= CrossReferenceLimits.maxTargetsPerTextMax
    ? n
    : null;
}

/**
 * Ergebnis des Abschnitts: gültige Einstellungen oder `null` (Eingabe ungültig). Unbekannte
 * Auswahlwerte (z. B. aus einer neueren Datei) fallen auf den Standard zurück.
 */
export function settingsOfDraft(draft: CrossReferenceSettingsDraft): CrossReferenceSettings | null {
  const max = parseMaxTargets(draft.maxTargetsText);
  if (max === null) return null;
  const s = draft.settings;
  const d = DefaultCrossReferenceSettings;
  return {
    contactMirror: (ContactMirrorModes as readonly string[]).includes(s.contactMirror)
      ? s.contactMirror
      : d.contactMirror,
    contactMirrorConnectionNames: s.contactMirrorConnectionNames,
    contactMirrorFreeContacts: s.contactMirrorFreeContacts,
    showMainOnSecondary: s.showMainOnSecondary,
    continuations: (ContinuationReferenceModes as readonly string[]).includes(s.continuations)
      ? s.continuations
      : d.continuations,
    potentialConnectors: (PotentialConnectorReferenceModes as readonly string[]).includes(
      s.potentialConnectors,
    )
      ? s.potentialConnectors
      : d.potentialConnectors,
    maxTargetsPerText: max,
  };
}
