import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Language } from '@ecad/core/contracts';
import { imageName, isTutorial, linkTarget, locate, search, type Book, type Chapter } from './book';
import { plainText, type Block, type Inline } from './markdown';

export interface ManualViewProps {
  readonly book: Book;
  readonly images: ReadonlyMap<string, string>;
  readonly language: Language;
  readonly onLanguage: (language: Language) => void;
}

const LanguageNames: Readonly<Record<Language, string>> = { de: 'Deutsch', en: 'English' };

/** Text kommt nur als React-Kind in die Seite, nie als HTML. */
function renderInline(
  nodes: readonly Inline[],
  chapter: Chapter,
  images: ReadonlyMap<string, string>,
  missing: (alt: string) => string,
): ReactNode {
  return nodes.map((node, i) => {
    const children = (inner: readonly Inline[]) => renderInline(inner, chapter, images, missing);
    switch (node.type) {
      case 'text':
        return <Fragment key={i}>{node.text}</Fragment>;
      case 'code':
        return <code key={i}>{node.text}</code>;
      case 'strong':
        return <strong key={i}>{children(node.children)}</strong>;
      case 'em':
        return <em key={i}>{children(node.children)}</em>;
      case 'link': {
        const target = linkTarget(node.href, chapter.id);
        return target.kind === 'page' ? (
          <a key={i} href={target.hash}>
            {children(node.children)}
          </a>
        ) : (
          <Fragment key={i}>{children(node.children)}</Fragment>
        );
      }
      case 'image': {
        const name = imageName(node.src);
        const url = name === null ? undefined : images.get(name);
        return url === undefined ? (
          <span key={i} className="missing-image">
            {missing(node.alt)}
          </span>
        ) : (
          <img key={i} src={url} alt={node.alt} />
        );
      }
    }
  });
}

function BlockView({
  block,
  inline,
}: {
  readonly block: Block;
  readonly inline: (nodes: readonly Inline[]) => ReactNode;
}) {
  switch (block.type) {
    case 'heading': {
      const Tag = `h${String(block.level)}` as 'h1' | 'h2' | 'h3' | 'h4';
      return <Tag id={block.id}>{inline(block.children)}</Tag>;
    }
    case 'paragraph':
      return <p>{inline(block.children)}</p>;
    case 'code':
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag>
          {block.items.map((item, i) => (
            <li key={i}>
              {inline(item.children)}
              {item.sublists.map((sub, j) => (
                <BlockView key={j} block={sub} inline={inline} />
              ))}
            </li>
          ))}
        </Tag>
      );
    }
    case 'table':
      return (
        <table>
          <thead>
            <tr>
              {block.header.map((cell, i) => (
                <th key={i} scope="col">
                  {inline(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i}>{inline(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
  }
}

function Contents({
  entries,
  current,
}: {
  readonly entries: readonly Chapter[];
  readonly current: Chapter;
}) {
  return (
    <ul>
      {entries.map((entry) => (
        <li key={entry.id}>
          <a href={`#${entry.id}`} aria-current={entry.id === current.id ? 'page' : undefined}>
            {entry.title}
          </a>
          {entry.id === current.id ? (
            <ul>
              {entry.blocks.map((block) =>
                block.type === 'heading' && block.level === 2 ? (
                  <li key={block.id}>
                    <a href={`#${entry.id}#${block.id}`}>{plainText(block.children)}</a>
                  </li>
                ) : null,
              )}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Handbuchfenster: links Suche und Inhaltsverzeichnis, rechts ein Kapitel. Die Stelle steht in der Adresse. */
export function ManualView({ book, images, language, onLanguage }: ManualViewProps) {
  const { t } = useTranslation();
  const [hash, setHash] = useState(() => window.location.hash);
  const [query, setQuery] = useState('');
  const main = useRef<HTMLElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const { chapter, anchor } = locate(book, language, hash);
  const hits = useMemo(() => search(book[language], query), [book, language, query]);
  const searching = query.trim() !== '';
  const tutorial = book[language].filter(isTutorial);

  useEffect(() => {
    const onHash = (): void => {
      setHash(window.location.hash);
      setQuery('');
    };
    const onKey = (event: KeyboardEvent): void => {
      const command = event.ctrlKey || event.metaKey;
      if (command && event.key.toLowerCase() === 'p') window.print();
      else if (command && event.key.toLowerCase() === 'f') searchField.current?.focus();
      else if (event.altKey && event.key === 'ArrowLeft') window.history.back();
      else if (event.altKey && event.key === 'ArrowRight') window.history.forward();
      else if (event.key === 'Escape') setQuery('');
      else return;
      event.preventDefault();
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    document.title = t('manualWindow.title');
    document.documentElement.lang = language;
  }, [t, language]);

  useEffect(() => {
    if (searching) return;
    const target = anchor === '' ? null : document.getElementById(anchor);
    if (target !== null) target.scrollIntoView();
    else if (main.current !== null) main.current.scrollTop = 0;
  }, [chapter, anchor, searching, hash]);

  const inline = (nodes: readonly Inline[]): ReactNode =>
    renderInline(nodes, chapter, images, (alt) => t('manualWindow.missingImage', { alt }));

  return (
    <div className="manual">
      <nav aria-label={t('manualWindow.contents')}>
        <input
          ref={searchField}
          type="search"
          data-testid="manual-search"
          aria-label={t('manualWindow.search')}
          placeholder={t('manualWindow.search')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
          }}
        />
        <div className="manual-buttons">
          <button
            type="button"
            onClick={() => {
              window.history.back();
            }}
          >
            {t('manualWindow.back')}
          </button>
          <button
            type="button"
            onClick={() => {
              window.history.forward();
            }}
          >
            {t('manualWindow.forward')}
          </button>
          <button
            type="button"
            data-testid="manual-print"
            onClick={() => {
              window.print();
            }}
          >
            {t('manualWindow.print')}
          </button>
        </div>
        <label>
          {t('manualWindow.language')}
          <select
            data-testid="manual-language"
            value={language}
            onChange={(e) => {
              onLanguage(e.target.value as Language);
            }}
          >
            {(['de', 'en'] as const).map((id) => (
              <option key={id} value={id}>
                {LanguageNames[id]}
              </option>
            ))}
          </select>
        </label>
        <div data-testid="manual-contents">
          {tutorial.length === 0 ? null : (
            <>
              <h2>{t('manualWindow.tutorial')}</h2>
              <Contents entries={tutorial} current={chapter} />
              <h2>{t('manualWindow.reference')}</h2>
            </>
          )}
          <Contents
            entries={book[language].filter((entry) => !isTutorial(entry))}
            current={chapter}
          />
        </div>
      </nav>
      <main ref={main} tabIndex={-1}>
        {searching ? (
          <section data-testid="manual-results">
            <p role="status">
              {hits.length === 0
                ? t('manualWindow.noResults')
                : t('manualWindow.results', { count: hits.length })}
            </p>
            <ul>
              {hits.map((hit) => (
                <li key={hit.hash}>
                  <a
                    href={hit.hash}
                    onClick={() => {
                      setQuery('');
                    }}
                  >
                    {hit.chapter === hit.section ? hit.chapter : `${hit.chapter}: ${hit.section}`}
                  </a>
                  <p>{hit.snippet}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <article data-testid="manual-chapter" data-chapter={chapter.id} hidden={searching}>
          {chapter.language !== language ? (
            <p className="note" lang={language}>
              {t('manualWindow.germanOnly')}
            </p>
          ) : null}
          <div lang={chapter.language}>
            {chapter.blocks.map((block, i) => (
              <BlockView key={`${chapter.id}-${String(i)}`} block={block} inline={inline} />
            ))}
          </div>
        </article>
      </main>
    </div>
  );
}
