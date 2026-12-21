import type {
  ArticleAssignment,
  ArticleOwnerRef,
  ArticleUsage,
  ArticleUsageOrigin,
} from '../contracts/articles';
import { ArticleLimits } from '../contracts/articles';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { PropertyField, PropertyGroup } from '../contracts/inspector';
import { resolveDeviceUsages } from '../articles/resolve';

/**
 * Gruppe „Artikel“ des Eigenschaftenfensters (M6, ADR 0035): wirksame Artikel eines Besitzers mit Herkunft
 * (eigen / vom Typ / Zubehör) und änderbarer Menge. Feldschlüssel `article.<Zeile>.<Feld>`; Zeile =
 * Zuordnungs-ID bzw. `<Zuordnungs-ID>_<Artikel-ID>` bei Zubehör.
 */

export const ArticleFieldPattern = /^article\.([A-Za-z0-9-]+)(?:_([A-Za-z0-9-]+))?\.(\w+)$/;
export const ArticleFieldNames = ['name', 'origin', 'quantity', 'resolved', 'variant'] as const;
export type ArticleFieldName = (typeof ArticleFieldNames)[number];

export interface ParsedArticleKey {
  readonly assignmentId: EntityId;
  /** Nur bei Zubehörzeilen. */
  readonly accessoryArticleId: EntityId | null;
  readonly field: ArticleFieldName;
}

export function parseArticleKey(key: string): ParsedArticleKey | undefined {
  const m = ArticleFieldPattern.exec(key);
  if (m === null) return undefined;
  const field = m[3] as ArticleFieldName;
  if (!ArticleFieldNames.includes(field)) return undefined;
  return { assignmentId: m[1] ?? '', accessoryArticleId: m[2] ?? null, field };
}

interface Line {
  readonly key: string;
  readonly articleId: EntityId;
  readonly origin: ArticleUsageOrigin;
  readonly assignment: ArticleAssignment | undefined;
  /** Ausgerechnete Menge (1/1000). */
  readonly resolved: number;
  readonly editable: boolean;
}

function articleLabel(state: DocumentState, id: EntityId): string {
  const a = state.articles.get(id);
  if (a === undefined) return '';
  const tail = a.description === '' ? '' : ` – ${a.description}`;
  return `${a.manufacturer} ${a.orderNumber}${tail}`;
}

function deviceOf(state: DocumentState, owner: ArticleOwnerRef): EntityId | null {
  switch (owner.kind) {
    case 'device':
      return owner.id;
    case 'stripEntry': {
      const e = state.stripEntries.get(owner.id);
      return e === undefined ? null : (state.terminalStrips.get(e.stripId)?.deviceId ?? null);
    }
    case 'terminalBridge': {
      const b = state.terminalBridges.get(owner.id);
      return b === undefined ? null : (state.terminalStrips.get(b.stripId)?.deviceId ?? null);
    }
    default:
      return null;
  }
}

/** Zeilen des Besitzers: wirksame Verwendungen bzw. (Typen) alle eigenen Zuordnungen. */
function linesOf(state: DocumentState, owner: ArticleOwnerRef): Line[] {
  if (owner.kind === 'terminalType' || owner.kind === 'cableType') {
    return state.getAssignmentIds(owner).flatMap((id) => {
      const a = state.articleAssignments.get(id);
      return a === undefined
        ? []
        : [
            {
              key: a.id,
              articleId: a.articleId,
              origin: 'own' as const,
              assignment: a,
              resolved: a.quantity,
              editable: true,
            },
          ];
    });
  }
  const deviceId = deviceOf(state, owner);
  if (deviceId === null) return [];
  const usages = resolveDeviceUsages(state, [deviceId]).usages;
  const mine = (u: ArticleUsage): boolean =>
    owner.kind === 'device'
      ? u.stripEntryId === null && u.bridgeId === null
      : owner.kind === 'stripEntry'
        ? u.stripEntryId === owner.id
        : u.bridgeId === owner.id;
  return usages.filter(mine).map((u) => ({
    key: u.origin === 'accessory' ? `${u.assignmentId}_${u.articleId}` : u.assignmentId,
    articleId: u.articleId,
    origin: u.origin,
    assignment: state.articleAssignments.get(u.assignmentId),
    resolved: u.quantity,
    editable: u.origin === 'own',
  }));
}

const optionsOrigin = (['own', 'terminalType', 'cableType', 'accessory'] as const).map((v) => ({
  value: v,
  labelKey: `inspector.option.articleOrigin.${v}`,
}));

/** Felder der Gruppe „Artikel“ eines Besitzers (leer, wenn er keine Artikel hat). */
export function articleFields(state: DocumentState, owner: ArticleOwnerRef): PropertyField[] {
  const out: PropertyField[] = [];
  for (const line of linesOf(state, owner)) {
    const base = `article.${line.key}`;
    out.push(
      {
        key: `${base}.name`,
        labelKey: 'inspector.field.article.name',
        type: 'text',
        value: articleLabel(state, line.articleId),
        readOnly: true,
      },
      {
        key: `${base}.origin`,
        labelKey: 'inspector.field.article.origin',
        type: 'enum',
        value: line.origin,
        readOnly: true,
        options: optionsOrigin,
      },
      {
        key: `${base}.quantity`,
        labelKey: 'inspector.field.article.quantity',
        type: 'integer',
        value:
          line.assignment !== undefined && line.origin !== 'accessory'
            ? line.assignment.quantity
            : line.resolved,
        readOnly: !line.editable,
        min: 1,
        max: ArticleLimits.maxQuantity,
      },
    );
    if (line.assignment?.quantityMode === 'perCableLength') {
      out.push({
        key: `${base}.resolved`,
        labelKey: 'inspector.field.article.resolved',
        type: 'integer',
        value: line.resolved,
        readOnly: true,
      });
    }
    if (line.assignment !== undefined && line.assignment.variant !== '') {
      out.push({
        key: `${base}.variant`,
        labelKey: 'inspector.field.article.variant',
        type: 'text',
        value: line.assignment.variant,
        readOnly: true,
      });
    }
  }
  return out;
}

/** Fertige Gruppe für Besitzer, die das Eigenschaftenfenster nicht als Ziel kennt (Typen, Brücken, Zubehör). */
export function buildArticlePropertyGroup(
  state: DocumentState,
  owner: ArticleOwnerRef,
): PropertyGroup | undefined {
  const fields = articleFields(state, owner);
  return fields.length === 0
    ? undefined
    : { id: 'article', labelKey: 'inspector.group.article', fields };
}
