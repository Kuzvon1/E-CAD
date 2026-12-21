import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildArticleTree, createStateDesignationFormatter } from '@ecad/core';
import type { ArticleTreeUsage } from '@ecad/core';
import type { ArticleOwnerRef, DocumentState, EntityId } from '@ecad/core/contracts';
import { openAssignArticle, openProjectArticles } from '../articles/articlesUi';
import { formatScaled } from '../articles/articleForm';
import { ContextMenu } from '../ui/ContextMenu';

export interface ArticleGroupProps {
  readonly state: DocumentState;
  readonly onReveal: (pageId: EntityId, objectId: EntityId) => void;
}

/** Besitzer, an dem die Verwendung hängt (Klemme/Pin/Zubehör, Brücke, sonst Betriebsmittel). */
export function usageOwner(usage: ArticleTreeUsage): ArticleOwnerRef {
  if (usage.stripEntryId !== null) return { kind: 'stripEntry', id: usage.stripEntryId };
  if (usage.bridgeId !== null) return { kind: 'terminalBridge', id: usage.bridgeId };
  return { kind: 'device', id: usage.deviceId };
}

/**
 * Navigator-Gruppe „Artikel“ (M6): Projektartikel mit ihren Verwendungen. Zugeklappt wird der Baum nicht
 * berechnet. Doppelklick: Artikel → Fenster „Projektartikel“, Verwendung → Darstellung.
 */
export function ArticleGroup({ state, onReveal }: ArticleGroupProps) {
  const { t, i18n } = useTranslation();
  const separator = i18n.language === 'en' ? '.' : ',';
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; owner: ArticleOwnerRef } | null>(null);
  const tree = useMemo(
    () =>
      open
        ? buildArticleTree(state, {
            filter: '',
            formatDesignation: createStateDesignationFormatter(state),
          })
        : [],
    [state, open],
  );
  const reveal = (deviceId: EntityId): void => {
    for (const id of state.getDeviceObjectIds(deviceId)) {
      const object = state.pageObjects.get(id);
      if (object !== undefined) {
        onReveal(object.pageId, id);
        return;
      }
    }
  };

  return (
    <div className="article-group" data-testid="article-group">
      <button
        type="button"
        className="tree-row group"
        data-testid="article-group-toggle"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {open ? '▾' : '▸'} {t('articles.navigator.title')}
      </button>
      {!open ? null : (
        <ul className="tree">
          {tree.length === 0 ? <li className="hint">{t('articles.navigator.empty')}</li> : null}
          {tree.map((article) => (
            <li key={article.articleId}>
              <button
                type="button"
                className="tree-row device"
                data-testid="navigator-article"
                data-order-number={article.orderNumber}
                onDoubleClick={() => {
                  openProjectArticles(article.articleId);
                }}
              >
                <span className="designation">
                  {article.manufacturer} {article.orderNumber}
                </span>
                <span className="page-title">
                  {' '}
                  {formatScaled(article.totalQuantity, 3, separator)}
                </span>
                {article.unused ? (
                  <span className="badge">{t('articles.navigator.unused')}</span>
                ) : null}
              </button>
              <ul>
                {article.usages.map((usage) => (
                  <li
                    key={[
                      usage.assignmentId,
                      usage.deviceId,
                      usage.stripEntryId ?? '',
                      usage.bridgeId ?? '',
                    ].join('|')}
                  >
                    <button
                      type="button"
                      className="tree-row representation"
                      style={{ paddingLeft: '22px' }}
                      data-testid="navigator-article-usage"
                      data-label={usage.label}
                      onDoubleClick={() => {
                        reveal(usage.deviceId);
                      }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setMenu({ x: event.clientX, y: event.clientY, owner: usageOwner(usage) });
                      }}
                    >
                      <span className="page-title">
                        {usage.label}
                        {usage.entryName === '' ? '' : `:${usage.entryName}`} (
                        {formatScaled(usage.quantity, 3, separator)})
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {menu === null ? null : (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          testId="article-context-menu"
          items={[
            {
              id: 'assignArticle',
              label: t('articles.assign.button'),
              onSelect: () => {
                openAssignArticle([menu.owner]);
              },
            },
          ]}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
    </div>
  );
}
