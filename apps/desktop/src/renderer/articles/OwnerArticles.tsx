import { useTranslation } from 'react-i18next';
import {
  buildArticlePropertyGroup,
  createOwnerArticleEditCommand,
  parseArticleKey,
} from '@ecad/core';
import type { ArticleOwnerRef, Command, DocumentState, PropertyField } from '@ecad/core/contracts';
import { CommitInput } from '../terminals/CommitInput';
import { openAssignArticle } from './articlesUi';
import { formatScaled, parseScaled } from './articleForm';

export interface OwnerArticlesProps {
  readonly state: DocumentState;
  readonly owner: ArticleOwnerRef;
  /** Ein Befehl = ein Undo-Schritt; Ergebnis und Fehler behandelt das umgebende Fenster. */
  readonly execute: (command: Command) => unknown;
  /** Ungültige Mengeneingabe. */
  readonly onInvalid: (message: string) => void;
  /** Überschrift der Gruppe (z. B. Typname). */
  readonly label: string;
}

interface Line {
  readonly key: string;
  readonly fields: ReadonlyMap<string, PropertyField>;
}

const textOf = (field: PropertyField | undefined): string =>
  typeof field?.value === 'string' ? field.value : '';

/** Felder der core-Gruppe je Zeile (Zuordnung bzw. Zubehör) zusammenfassen. */
function linesOf(fields: readonly PropertyField[]): Line[] {
  const lines = new Map<string, Map<string, PropertyField>>();
  for (const f of fields) {
    const parsed = parseArticleKey(f.key);
    if (parsed === undefined) continue;
    const key = f.key.slice(0, f.key.lastIndexOf('.'));
    const line = lines.get(key) ?? new Map<string, PropertyField>();
    line.set(parsed.field, f);
    lines.set(key, line);
  }
  return [...lines].map(([key, map]) => ({ key, fields: map }));
}

/**
 * Artikel eines Besitzers ohne eigenes Ziel im Eigenschaftenfenster (Klemme/Zubehör im Leistenfenster,
 * Brücke, Klemmentyp, Kabeltyp, Kabel): Liste mit Herkunft, änderbare Menge und „Artikel zuordnen“.
 */
export function OwnerArticles({ state, owner, execute, onInvalid, label }: OwnerArticlesProps) {
  const { t, i18n } = useTranslation();
  const separator = i18n.language === 'en' ? '.' : ',';
  const group = buildArticlePropertyGroup(state, owner);
  const lines = linesOf(group?.fields ?? []);

  const commit = (field: PropertyField, text: string): void => {
    const value = parseScaled(text, 3);
    if (value === null || value <= 0) {
      onInvalid(t('articles.assign.invalidQuantity'));
      return;
    }
    const command = createOwnerArticleEditCommand(owner, [{ key: field.key, value }]);
    if (command.ok) execute(command.value);
  };

  return (
    <fieldset
      className="owner-articles"
      data-testid="owner-articles"
      data-owner-kind={owner.kind}
      data-owner-id={owner.id}
    >
      <legend>{label}</legend>
      {lines.map(({ key, fields }) => {
        const quantity = fields.get('quantity');
        const origin = fields.get('origin');
        const resolved = fields.get('resolved');
        return (
          <div className="row" data-testid="owner-article-row" key={key}>
            <span data-testid="owner-article-name">{textOf(fields.get('name'))}</span>
            <span className="hint">{t(`inspector.option.articleOrigin.${textOf(origin)}`)}</span>
            {quantity === undefined ? null : (
              <CommitInput
                testId="owner-article-quantity"
                label={t('inspector.field.article.quantity')}
                inputMode="decimal"
                disabled={quantity.readOnly}
                value={formatScaled(Number(quantity.value), 3, separator)}
                onCommit={(text) => {
                  commit(quantity, text);
                }}
              />
            )}
            {resolved === undefined ? null : (
              <span className="hint">
                {t('inspector.field.article.resolved')}:{' '}
                {formatScaled(Number(resolved.value), 3, separator)}
              </span>
            )}
          </div>
        );
      })}
      <button
        type="button"
        data-testid="assign-article-button"
        onClick={() => {
          openAssignArticle([owner]);
        }}
      >
        {t('articles.assign.button')}
      </button>
    </fieldset>
  );
}
