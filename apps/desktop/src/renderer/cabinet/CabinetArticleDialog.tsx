import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArticleData, ArticleSearchResult, EcadRendererApiM6 } from '@ecad/core/contracts';
import { keyText } from '../articles/articleForm';
import { useDescribe } from '../articles/useDescribe';
import { Field, Modal } from '../ui/Modal';
import { VirtualTree, type TreeRow } from '../ui/VirtualTree';

const SearchDebounceMs = 150;
const Limit = 100;

export interface CabinetArticleDialogProps {
  readonly api: EcadRendererApiM6;
  readonly profileName: string;
  readonly onChoose: (article: ArticleData) => void;
  readonly onClose: () => void;
}

/** Artikel für ein Schienen- oder Kanalprofil im Artikelstamm suchen. */
export function CabinetArticleDialog(props: CabinetArticleDialogProps) {
  const { api } = props;
  const { t } = useTranslation();
  const describe = useDescribe();
  const [text, setText] = useState('');
  const [hits, setHits] = useState<ArticleSearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      void api.articles.search({ text, offset: 0, limit: Limit }).then((r) => {
        if (!current) return;
        if (r.ok) setHits(r.value);
        setError(r.ok ? null : describe(r.error));
      });
    }, SearchDebounceMs);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, text, describe]);

  const items: readonly ArticleData[] = hits?.items ?? [];
  const selected = items.find((a) => keyText(a) === chosen);
  const rows: TreeRow[] = items.map((article) => {
    const id = keyText(article);
    const label = [article.manufacturer, article.orderNumber, article.description]
      .filter((x) => x !== '')
      .join(' · ');
    return {
      id,
      level: 1,
      text: label,
      selected: id === chosen,
      onActivate: () => {
        props.onChoose(article);
      },
      render: (item) => (
        <div
          {...item}
          className={id === chosen ? 'rule-row selected' : 'rule-row'}
          data-testid="cabinet-article-hit"
          onClick={() => {
            setChosen(id);
          }}
          onFocus={() => {
            item.onFocus?.();
            setChosen(id);
          }}
          onDoubleClick={() => {
            props.onChoose(article);
          }}
        >
          {label}
        </div>
      ),
    };
  });

  return (
    <Modal
      title={t('cabinet.material.dialogTitle', { profile: props.profileName })}
      testId="cabinet-article-dialog"
      onClose={props.onClose}
      onSubmit={() => {
        if (selected !== undefined) props.onChoose(selected);
      }}
      submitLabel={t('cabinet.material.assign')}
      submitDisabled={selected === undefined}
      error={error}
      wide
    >
      <Field label={t('cabinet.material.search')}>
        <input
          type="search"
          data-testid="cabinet-article-search"
          autoFocus
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
        />
      </Field>
      <VirtualTree
        kind="listbox"
        label={t('cabinet.material.results')}
        className="cabinet-article-list"
        rows={rows}
        empty={<p className="hint">{t('cabinet.material.noHits')}</p>}
      />
    </Modal>
  );
}
