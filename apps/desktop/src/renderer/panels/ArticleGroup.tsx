import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildArticleTree,
  createDeviceFunctionLookup,
  createStateDesignationFormatter,
} from '@ecad/core';
import type { ArticleTreeUsage } from '@ecad/core';
import type { ArticleOwnerRef, DocumentState, EntityId } from '@ecad/core/contracts';
import {
  openAssignArticle,
  openProjectArticles,
  openSuggest,
  openSwap,
} from '../articles/articlesUi';
import { formatScaled } from '../articles/articleForm';
import { ContextMenu } from '../ui/ContextMenu';
import { useToggleSet } from '../ui/useToggleSet';
import { VirtualTree, type TreeRow } from '../ui/VirtualTree';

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
  const [menu, setMenu] = useState<{ x: number; y: number; usage: ArticleTreeUsage } | null>(null);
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
  const [closed, toggle] = useToggleSet();
  const reveal = (deviceId: EntityId): void => {
    for (const id of state.getDeviceObjectIds(deviceId)) {
      const object = state.pageObjects.get(id);
      if (object !== undefined) {
        onReveal(object.pageId, id);
        return;
      }
    }
  };

  const rows: TreeRow[] = [];
  for (const article of tree) {
    const expandable = article.usages.length > 0;
    const expanded = expandable && !closed.has(article.articleId);
    const openArticle = (): void => {
      openProjectArticles(article.articleId);
    };
    rows.push({
      id: article.articleId,
      level: 1,
      group: article.articleId,
      text: `${article.manufacturer} ${article.orderNumber}`,
      ...(expandable ? { expanded } : {}),
      onToggle: () => {
        toggle(article.articleId);
      },
      onActivate: openArticle,
      render: (item) => (
        <button
          {...item}
          type="button"
          className="tree-row device"
          data-testid="navigator-article"
          data-order-number={article.orderNumber}
          onDoubleClick={openArticle}
        >
          <span className="designation">
            {article.manufacturer} {article.orderNumber}
          </span>
          <span className="page-title"> {formatScaled(article.totalQuantity, 3, separator)}</span>
          {article.unused ? <span className="badge">{t('articles.navigator.unused')}</span> : null}
        </button>
      ),
    });
    if (!expanded) continue;
    for (const usage of article.usages) {
      const show = (): void => {
        reveal(usage.deviceId);
      };
      rows.push({
        id: [
          article.articleId,
          usage.assignmentId,
          usage.deviceId,
          usage.stripEntryId ?? '',
          usage.bridgeId ?? '',
        ].join('|'),
        level: 2,
        group: article.articleId,
        text: usage.label,
        onActivate: show,
        render: (item) => (
          <button
            {...item}
            type="button"
            className="tree-row representation"
            data-testid="navigator-article-usage"
            data-label={usage.label}
            onDoubleClick={show}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu({ x: event.clientX, y: event.clientY, usage });
            }}
          >
            <span className="page-title">
              {usage.label}
              {usage.entryName === '' ? '' : `:${usage.entryName}`} (
              {formatScaled(usage.quantity, 3, separator)})
            </span>
          </button>
        ),
      });
    }
  }

  const menuOwner = menu === null ? null : usageOwner(menu.usage);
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
        <VirtualTree
          rows={rows}
          label={t('articles.navigator.title')}
          empty={<p className="hint">{t('articles.navigator.empty')}</p>}
        />
      )}
      {menu === null || menuOwner === null ? null : (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          testId="article-context-menu"
          items={[
            {
              id: 'assignArticle',
              label: t('articles.assign.button'),
              onSelect: () => {
                openAssignArticle([menuOwner]);
              },
            },
            // Vorschlag und Tausch vergleichen Kontakte; Klemmen, Brücken, Leisten, Kabel und SPS haben eigene Modelle
            // (ADR 0086, 0089).
            ...(menuOwner.kind === 'device' &&
            menu.usage.origin === 'own' &&
            !createDeviceFunctionLookup(state).hasOwnModel(menuOwner.id)
              ? [
                  {
                    id: 'suggestArticle',
                    label: t('menu.tools.suggestArticle'),
                    onSelect: () => {
                      openSuggest(menuOwner.id);
                    },
                  },
                  {
                    id: 'swapArticle',
                    label: t('menu.tools.swapArticle'),
                    onSelect: () => {
                      openSwap(menuOwner.id, menu.usage.assignmentId);
                    },
                  },
                ]
              : []),
          ]}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
    </div>
  );
}
