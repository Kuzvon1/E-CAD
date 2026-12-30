/**
 * Logik der Makro-Dialoge ohne React: aus der Auswahl die Werte sammeln, die man beim Einfügen abfragen kann,
 * und daraus Platzhalter, Marken und Wertesätze bauen (ADR 0065).
 */
import {
  createMacro,
  createStateDesignationFormatter,
  err,
  findMacroTargets,
  ok,
  validateMacroFile,
} from '@ecad/core';
import {
  MacroFormat,
  MacroLimits,
  type ClipboardPayload,
  type DocumentState,
  type EcadResult,
  type EntityId,
  type ImageAsset,
  type Language,
  type Macro,
  type MacroBinding,
  type MacroNotice,
  type MacroPlaceholder,
  type MacroPlaceholderKind,
  type MacroValueSet,
} from '@ecad/core/contracts';

/** Stelle im Makro, die ein abgefragter Wert füllt. */
export type CandidateSource =
  | { readonly type: 'text'; readonly objectId: EntityId }
  | { readonly type: 'description'; readonly deviceId: EntityId }
  | { readonly type: 'property'; readonly deviceId: EntityId; readonly key: string }
  | { readonly type: 'continuation'; readonly objectId: EntityId }
  | { readonly type: 'potential'; readonly potentialId: EntityId }
  | { readonly type: 'crossSection'; readonly objectIds: readonly EntityId[] }
  | { readonly type: 'color'; readonly objectIds: readonly EntityId[] }
  | { readonly type: 'article'; readonly assignmentId: EntityId };

export interface Candidate {
  readonly id: string;
  readonly kind: MacroPlaceholderKind;
  readonly source: CandidateSource;
  /** Kennzeichen des Betriebsmittels bzw. '' (für die Beschriftung der Zeile). */
  readonly device: string;
  /** Anzahl der Leitungen (nur Querschnitt und Farbe). */
  readonly count: number;
  /** Aktueller Wert in der Schreibweise des Platzhalters (Querschnitt 1/1000 mm², Artikel-ID). */
  readonly value: string;
}

/** Alle Werte der Nutzlast, die sich beim Einfügen abfragen lassen. */
export function collectCandidates(content: ClipboardPayload): Candidate[] {
  const out: Candidate[] = [];
  const codes = new Map(content.devices.map((d) => [d.id, `-${d.productCode}`] as const));
  for (const d of content.devices) {
    const device = codes.get(d.id) ?? '';
    if (d.description !== '') {
      out.push({
        id: `description:${d.id}`,
        kind: 'text',
        source: { type: 'description', deviceId: d.id },
        device,
        count: 1,
        value: d.description,
      });
    }
    for (const [key, value] of Object.entries(d.properties)) {
      if (value === '') continue;
      out.push({
        id: `property:${d.id}:${key}`,
        kind: 'text',
        source: { type: 'property', deviceId: d.id, key },
        device,
        count: 1,
        value,
      });
    }
  }
  const sections = new Map<number, EntityId[]>();
  const colors = new Map<string, EntityId[]>();
  for (const o of content.objects) {
    if (o.kind === 'text') {
      out.push({
        id: `text:${o.id}`,
        kind: 'text',
        source: { type: 'text', objectId: o.id },
        device: '',
        count: 1,
        value: o.content,
      });
    } else if (o.kind === 'continuation') {
      out.push({
        id: `continuation:${o.id}`,
        kind: 'text',
        source: { type: 'continuation', objectId: o.id },
        device: '',
        count: 1,
        value: o.name,
      });
    } else if (o.kind === 'wire') {
      const { crossSection, color } = o.attributes;
      if (crossSection !== null) {
        sections.set(crossSection, [...(sections.get(crossSection) ?? []), o.id]);
      }
      if (color !== null) colors.set(color, [...(colors.get(color) ?? []), o.id]);
    }
  }
  for (const p of content.potentials ?? []) {
    out.push({
      id: `potential:${p.id}`,
      kind: 'text',
      source: { type: 'potential', potentialId: p.id },
      device: '',
      count: 1,
      value: p.name,
    });
  }
  for (const [value, objectIds] of [...sections].sort((a, b) => a[0] - b[0])) {
    out.push({
      id: `crossSection:${String(value)}`,
      kind: 'crossSection',
      source: { type: 'crossSection', objectIds },
      device: '',
      count: objectIds.length,
      value: String(value),
    });
  }
  for (const [value, objectIds] of [...colors].sort((a, b) => a[0].localeCompare(b[0]))) {
    out.push({
      id: `color:${value}`,
      kind: 'color',
      source: { type: 'color', objectIds },
      device: '',
      count: objectIds.length,
      value,
    });
  }
  for (const a of content.articleAssignments ?? []) {
    const owner = a.owner.kind === 'device' ? (codes.get(a.owner.id) ?? '') : '';
    out.push({
      id: `article:${a.id}`,
      kind: 'article',
      source: { type: 'article', assignmentId: a.id },
      device: owner,
      count: 1,
      value: a.articleId,
    });
  }
  return out;
}

/** Eine angekreuzte Zeile: Frage beim Einfügen und bei Texten der veränderliche Teil. */
export interface ChosenCandidate {
  readonly candidate: Candidate;
  /** Name der Abfrage; gleiche Namen (und gleiche Art) werden zu EINER Abfrage. */
  readonly label: string;
  /** Nur Texte: Teil des Textes, der ersetzt wird. */
  readonly part: string;
}

/** Eine Abfrage mit allen Stellen, die sie füllt. */
export interface Question {
  readonly label: string;
  readonly kind: MacroPlaceholderKind;
  readonly defaultValue: string;
  readonly rows: readonly ChosenCandidate[];
}

export const questionKey = (q: Pick<Question, 'kind' | 'label'>): string => `${q.kind}|${q.label}`;

export function buildQuestions(chosen: readonly ChosenCandidate[]): Question[] {
  const out = new Map<
    string,
    { label: string; kind: MacroPlaceholderKind; rows: ChosenCandidate[] }
  >();
  for (const row of chosen) {
    const label = row.label.trim();
    const key = questionKey({ kind: row.candidate.kind, label });
    const found = out.get(key);
    if (found === undefined) out.set(key, { label, kind: row.candidate.kind, rows: [row] });
    else found.rows.push(row);
  }
  return [...out.values()].map((q) => {
    const first = q.rows[0];
    const value = first === undefined ? '' : first.candidate.value;
    return {
      ...q,
      defaultValue: q.kind === 'text' ? (first?.part ?? value) : value,
    };
  });
}

const Umlauts: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/** Schlüssel nach `placeholderKeyPattern` aus der Bezeichnung, eindeutig. */
export function placeholderKey(label: string, taken: ReadonlySet<string>): string {
  const words = label
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => Umlauts[c] ?? c)
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '');
  const joined = words
    .map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('')
    .replace(/^[0-9]+/, '');
  const stem = (joined === '' ? 'wert' : joined).slice(0, 28);
  let key = stem;
  for (let n = 2; taken.has(key); n++) key = `${stem}${String(n)}`;
  return key;
}

export interface ValueSetDraft {
  readonly name: string;
  /** Wert je `questionKey`; fehlt ein Eintrag, gilt die Vorgabe. */
  readonly values: Readonly<Record<string, string>>;
}

export interface MacroDraft {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly description: string;
  readonly chosen: readonly ChosenCandidate[];
  readonly valueSets: readonly ValueSetDraft[];
}

/** Ordnerangabe vereinheitlichen: `a / b/` → `a/b`. */
export function cleanCategory(text: string): string {
  return text
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .join('/');
}

function mark(text: string, part: string, key: string): string {
  return part === '' ? text : text.split(part).join(`{{${key}}}`);
}

function applyMarkers(
  content: ClipboardPayload,
  marks: readonly { source: CandidateSource; part: string; key: string }[],
): ClipboardPayload {
  let result = content;
  for (const { source, part, key } of marks) {
    const m = (text: string): string => mark(text, part, key);
    if (source.type === 'text' || source.type === 'continuation') {
      result = {
        ...result,
        objects: result.objects.map((o) => {
          if (o.id !== source.objectId) return o;
          if (o.kind === 'text') return { ...o, content: m(o.content) };
          return o.kind === 'continuation' ? { ...o, name: m(o.name) } : o;
        }),
      };
    } else if (source.type === 'description' || source.type === 'property') {
      result = {
        ...result,
        devices: result.devices.map((d) => {
          if (d.id !== source.deviceId) return d;
          if (source.type === 'description') return { ...d, description: m(d.description) };
          return {
            ...d,
            properties: { ...d.properties, [source.key]: m(d.properties[source.key] ?? '') },
          };
        }),
      };
    } else if (source.type === 'potential' && result.potentials !== undefined) {
      result = {
        ...result,
        potentials: result.potentials.map((p) =>
          p.id === source.potentialId ? { ...p, name: m(p.name) } : p,
        ),
      };
    }
  }
  return result;
}

export interface BuiltMacro {
  readonly macro: Macro;
  readonly notices: readonly MacroNotice[];
}

const emptyData = (id: string, name: string): Omit<Macro, 'discipline' | 'content'> => ({
  id,
  name,
  description: '',
  category: '',
  keywords: [],
  placeholders: [],
  valueSets: [],
});

/** Inhalt der Auswahl ohne Platzhalter (Grundlage des Dialogs und der Vorschau). */
export function draftContent(
  state: DocumentState,
  objectIds: readonly EntityId[],
  images: readonly ImageAsset[] = [],
): EcadResult<BuiltMacro> {
  const data = emptyData('00000000-0000-4000-8000-000000000000', 'x');
  return createMacro(state, objectIds, data, { images });
}

/** Fertiges Makro: Platzhalter, Bindungen, Marken und Wertesätze, am Ende geprüft. */
export function buildMacro(
  state: DocumentState,
  objectIds: readonly EntityId[],
  draft: MacroDraft,
  images: readonly ImageAsset[] = [],
): EcadResult<BuiltMacro> {
  const questions = buildQuestions(draft.chosen);
  const taken = new Set<string>();
  const keys = new Map<string, string>();
  const marks: { source: CandidateSource; part: string; key: string }[] = [];
  const placeholders: MacroPlaceholder[] = questions.map((q) => {
    const key = placeholderKey(q.label, taken);
    taken.add(key);
    keys.set(questionKey(q), key);
    const bindings: MacroBinding[] = [];
    for (const { candidate, part } of q.rows) {
      const source = candidate.source;
      if (source.type === 'crossSection' || source.type === 'color') {
        const field = source.type === 'color' ? 'wire.color' : 'wire.crossSection';
        for (const objectId of source.objectIds) bindings.push({ field, objectId });
      } else if (source.type === 'article') {
        bindings.push({ field: 'articleAssignment.article', assignmentId: source.assignmentId });
      } else {
        marks.push({ source, part, key });
      }
    }
    return {
      key,
      kind: q.kind,
      label: q.label.slice(0, MacroLimits.labelMaxLength),
      defaultValue: q.defaultValue,
      bindings,
    };
  });
  const valueSets: MacroValueSet[] = draft.valueSets.map((set) => ({
    name: set.name.trim(),
    values: Object.fromEntries(
      questions.flatMap((q) => {
        const value = set.values[questionKey(q)];
        const key = keys.get(questionKey(q));
        return value === undefined || key === undefined ? [] : [[key, value] as const];
      }),
    ),
  }));
  const created = createMacro(
    state,
    objectIds,
    {
      id: draft.id,
      name: draft.name.trim(),
      description: draft.description.trim(),
      category: cleanCategory(draft.category),
      keywords: [],
      placeholders,
      valueSets,
    },
    { images },
  );
  if (!created.ok) return created;
  const macro: Macro = {
    ...created.value.macro,
    content: applyMarkers(created.value.macro.content, marks),
  };
  const checked = validateMacroFile(
    { format: MacroFormat.id, formatVersion: MacroFormat.version, macro },
    { unknownFields: 'reject' },
  );
  if (!checked.ok) return err(checked.error);
  // Die Platzhalter sind erst mit den Marken benutzt.
  const notices = created.value.notices.filter((n) => n.code !== 'placeholderUnused');
  return ok({ macro, notices });
}

/**
 * Vorhandene Betriebsmittel, an die sich `sourceDeviceId` hängen lässt (Regel des Kerns: nach Funktion). Geräte mit
 * demselben Kennbuchstaben wie im Makro stehen oben.
 */
export function targetChoices(
  state: DocumentState,
  macro: Macro,
  sourceDeviceId: EntityId,
  language: Language,
): { readonly id: EntityId; readonly label: string }[] {
  const letters = (code: string): string => code.replace(/[0-9]+.*$/, '');
  const own = letters(
    macro.content.devices.find((d) => d.id === sourceDeviceId)?.productCode ?? '',
  );
  const format = createStateDesignationFormatter(state);
  return findMacroTargets(state, macro, sourceDeviceId)
    .flatMap((id) => {
      const device = state.devices.get(id);
      return device === undefined
        ? []
        : [{ id, label: format(device), same: letters(device.productCode) === own }];
    })
    .sort(
      (a, b) =>
        Number(b.same) - Number(a.same) ||
        a.label.localeCompare(b.label, language, { numeric: true }),
    )
    .map(({ id, label }) => ({ id, label }));
}
