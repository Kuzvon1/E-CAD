import type { ClipboardPayload } from '../contracts/editing';
import type { EcadError } from '../contracts/errors';
import { MacroLimits, type Macro, type MacroPlaceholder } from '../contracts/macro';
import { WireColorPattern, WireLimits } from '../contracts/wiring';
import { ecadError } from '../result';

/** Marken `{{schluessel}}` und Bindungen der Platzhalter (M11, ADR 0065). */

export type MacroErrorReason =
  'macroInvalid' | 'macroTooNew' | 'macroUnknownPlaceholder' | 'macroTooLarge';

export function macroError(
  reason: MacroErrorReason,
  params: Readonly<Record<string, string | number | boolean>> = {},
): EcadError {
  return ecadError('VALIDATION_FAILED', { reason, ...params }, reason);
}

const KeyPattern = new RegExp(MacroLimits.placeholderKeyPattern);
/** Nur `{{…}}` mit gültigem Schlüssel ist eine Marke; andere Klammern bleiben Text. */
const MarkerPattern = /\{\{([a-z][a-zA-Z0-9]{0,31})\}\}/g;

export const isPlaceholderKey = (key: string): boolean => KeyPattern.test(key);

/** Schlüssel aller Marken in den Textfeldern (`MacroTextFields`). */
export function findMarkers(content: ClipboardPayload): Set<string> {
  const found = new Set<string>();
  mapTexts(content, (text) => {
    for (const m of text.matchAll(MarkerPattern)) if (m[1] !== undefined) found.add(m[1]);
    return text;
  });
  return found;
}

/** Wendet `map` auf jedes Textfeld nach `MacroTextFields` an (neue Nutzlast, Quelle unverändert). */
function mapTexts(content: ClipboardPayload, map: (text: string) => string): ClipboardPayload {
  return {
    ...content,
    objects: content.objects.map((o) =>
      o.kind === 'text'
        ? { ...o, content: map(o.content) }
        : o.kind === 'continuation'
          ? { ...o, name: map(o.name) }
          : o,
    ),
    devices: content.devices.map((d) => ({
      ...d,
      description: map(d.description),
      properties: Object.fromEntries(Object.entries(d.properties).map(([k, v]) => [k, map(v)])),
    })),
    ...(content.potentials === undefined
      ? {}
      : { potentials: content.potentials.map((p) => ({ ...p, name: map(p.name) })) }),
  };
}

const CrossSectionText = /^[1-9][0-9]{0,8}$/;
const ColorText = new RegExp(WireColorPattern);

/** Passt der Wert zur Art des Platzhalters? Querschnitt und Farbe dürfen leer sein („nicht festgelegt“). */
export function isValidValue(
  placeholder: Pick<MacroPlaceholder, 'kind'>,
  value: unknown,
  articleIds: ReadonlySet<string>,
): value is string {
  if (typeof value !== 'string' || value.length > MacroLimits.valueMaxLength) return false;
  switch (placeholder.kind) {
    case 'text':
      return true;
    case 'crossSection':
      return (
        value === '' ||
        (CrossSectionText.test(value) && Number(value) <= WireLimits.maxCrossSection)
      );
    case 'color':
      return (
        value === '' ||
        (ColorText.test(value) && (value.length === 2 || value.slice(0, 2) !== value.slice(2)))
      );
    case 'article':
      return articleIds.has(value);
  }
}

/**
 * Werte je Schlüssel: die übergebenen, fehlende → Vorgabewert. Unbekannter Schlüssel →
 * `macroUnknownPlaceholder`, unpassender Wert → `macroInvalid`.
 */
export function resolveValues(
  macro: Macro,
  values: Readonly<Record<string, string>>,
): { ok: true; values: ReadonlyMap<string, string> } | { ok: false; error: EcadError } {
  const byKey = new Map(macro.placeholders.map((p) => [p.key, p] as const));
  for (const key of Object.keys(values)) {
    if (!byKey.has(key)) {
      return { ok: false, error: macroError('macroUnknownPlaceholder', { key }) };
    }
  }
  const articles = new Set((macro.content.articles ?? []).map((a) => a.id));
  const out = new Map<string, string>();
  for (const p of macro.placeholders) {
    const value = Object.hasOwn(values, p.key) ? values[p.key] : p.defaultValue;
    if (!isValidValue(p, value, articles)) {
      return { ok: false, error: macroError('macroInvalid', { field: `values.${p.key}` }) };
    }
    out.set(p.key, value);
  }
  return { ok: true, values: out };
}

/**
 * Nutzlast mit eingesetzten Werten. Marken werden in einem Durchgang ersetzt: Ein eingesetzter Wert wird
 * nicht noch einmal gelesen.
 */
export function applyValues(
  macro: Pick<Macro, 'content' | 'placeholders'>,
  values: ReadonlyMap<string, string>,
): ClipboardPayload {
  const texts = new Set(macro.placeholders.filter((p) => p.kind === 'text').map((p) => p.key));
  const content = mapTexts(macro.content, (text) =>
    text.replace(MarkerPattern, (marker, key: string) =>
      texts.has(key) ? (values.get(key) ?? marker) : marker,
    ),
  );
  const crossSections = new Map<string, number | null>();
  const colors = new Map<string, string | null>();
  const articles = new Map<string, string>();
  for (const p of macro.placeholders) {
    const value = values.get(p.key) ?? p.defaultValue;
    for (const b of p.bindings) {
      if (b.field === 'wire.crossSection') {
        crossSections.set(b.objectId, value === '' ? null : Number(value));
      } else if (b.field === 'wire.color') {
        colors.set(b.objectId, value === '' ? null : value);
      } else {
        articles.set(b.assignmentId, value);
      }
    }
  }
  return {
    ...content,
    objects: content.objects.map((o) => {
      if (o.kind !== 'wire') return o;
      const section = crossSections.get(o.id);
      const color = colors.get(o.id);
      if (section === undefined && color === undefined) return o;
      return {
        ...o,
        attributes: {
          ...o.attributes,
          ...(section === undefined ? {} : { crossSection: section }),
          ...(color === undefined ? {} : { color }),
        },
      };
    }),
    ...(content.articleAssignments === undefined
      ? {}
      : {
          articleAssignments: content.articleAssignments.map((a) => ({
            ...a,
            articleId: articles.get(a.id) ?? a.articleId,
          })),
        }),
  };
}
