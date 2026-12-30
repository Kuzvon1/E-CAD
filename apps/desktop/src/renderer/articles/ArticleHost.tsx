import { useEffect, useSyncExternalStore } from 'react';
import type {
  ArticleOwnerRef,
  ChangeSet,
  Command,
  DocumentState,
  EcadError,
  EcadRendererApiM6,
  EcadResult,
  Unsubscribe,
} from '@ecad/core/contracts';
import { ArticleMenuCommands } from '@ecad/core/contracts';
import {
  articlesUi,
  openArticleLibrary,
  openAssignArticle,
  openProjectArticles,
} from './articlesUi';
import { ArticleLibraryWindow } from './ArticleLibraryWindow';
import { AssignArticleDialog } from './AssignArticleDialog';
import { ProjectArticlesWindow } from './ProjectArticlesWindow';
import './articles.css';

/** Sicht auf den DocumentAdapter (`DocumentAdapter` erfüllt sie). */
export interface ArticleHostSource {
  readonly state: DocumentState | null;
  readonly subscribe: (listener: () => void) => Unsubscribe;
  execute(command: Command): EcadResult<ChangeSet>;
}

export interface ArticleHostProps {
  readonly api: EcadRendererApiM6;
  readonly adapter: ArticleHostSource;
  /**
   * Besitzer der aktuellen Auswahl für den Menübefehl „Artikel zuordnen“ (Betriebsmittel der ausgewählten
   * Darstellungen). Leer = der Befehl tut nichts.
   */
  readonly selectedOwners?: () => readonly ArticleOwnerRef[];
  readonly onError: (error: EcadError) => void;
}

/**
 * Einhängepunkt der Artikelfenster (M6 T10): `<ArticleHost api={api} adapter={adapter} onError={showError} />`
 * in `App.tsx`. Rendert das jeweils offene Fenster (Artikelstamm, Import, Projektartikel, Artikel zuordnen)
 * und reagiert auf die Menübefehle `manageArticleLibrary`, `importArticles`, `manageProjectArticles`,
 * `updateArticlesFromLibrary` und `assignArticles`. Andere Stellen öffnen Fenster über `openArticleLibrary`,
 * `openProjectArticles`, `openAssignArticle(owners)` (articlesUi.ts).
 */
export function ArticleHost({ api, adapter, selectedOwners, onError }: ArticleHostProps) {
  const request = useSyncExternalStore(articlesUi.subscribe, articlesUi.getSnapshot);

  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        const name: string = command;
        if (!ArticleMenuCommands.some((c) => c === name)) return;
        switch (name) {
          case 'manageArticleLibrary':
            openArticleLibrary();
            break;
          case 'importArticles':
            openArticleLibrary({ startImport: true });
            break;
          case 'manageProjectArticles':
          case 'updateArticlesFromLibrary':
            if (adapter.state !== null) openProjectArticles();
            break;
          case 'assignArticles': {
            const owners = selectedOwners?.() ?? [];
            if (adapter.state !== null && owners.length > 0) openAssignArticle(owners);
            break;
          }
          default:
            break;
        }
      }),
    [api, adapter, selectedOwners],
  );

  if (request === null) return null;
  switch (request.kind) {
    case 'library':
      return (
        <ArticleLibraryWindow
          api={api}
          startImport={request.startImport === true}
          onClose={articlesUi.close}
          onError={onError}
        />
      );
    case 'projectArticles':
      return (
        <ProjectArticlesWindow
          api={api}
          source={adapter}
          highlightId={request.highlightId}
          onClose={articlesUi.close}
          onError={onError}
        />
      );
    case 'assign':
      return (
        <AssignArticleDialog
          api={api}
          owners={request.owners}
          getState={() => adapter.state}
          execute={(command) => adapter.execute(command)}
          onClose={articlesUi.close}
          onError={onError}
        />
      );
    // M14: T4 – Dialog „Vorschlag und Tausch“.
    case 'suggest':
    case 'swap':
      return null;
  }
}
