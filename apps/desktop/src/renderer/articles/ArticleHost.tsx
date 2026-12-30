import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ArticleOwnerRef,
  ChangeSet,
  Command,
  DocumentState,
  EcadError,
  EcadRendererApiM6,
  EcadResult,
  EntityId,
  SymbolCatalog,
  Unsubscribe,
} from '@ecad/core/contracts';
import { ArticleFunctionMenuCommands, ArticleMenuCommands } from '@ecad/core/contracts';
import {
  articlesUi,
  openArticleLibrary,
  openAssignArticle,
  openProjectArticles,
  openSuggest,
  openSwap,
} from './articlesUi';
import { Modal } from '../ui/Modal';
import { ArticleMatchDialog } from './ArticleMatchDialog';
import { SymbolCatalogContext } from './functionSymbols';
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
  /** Katalog der Sitzung für die Schaltzeichen der Funktionen; ohne Angabe nur die mitgelieferten. */
  readonly catalog?: SymbolCatalog;
}

/** Vorschlag und Tausch gelten für genau ein Betriebsmittel (ADR 0089). */
function singleDevice(owners: readonly ArticleOwnerRef[]): EntityId | null {
  const [owner] = owners;
  return owners.length === 1 && owner?.kind === 'device' ? owner.id : null;
}

/**
 * Einhängepunkt der Artikelfenster (M6 T10): `<ArticleHost api={api} adapter={adapter} onError={showError} />`
 * in `App.tsx`. Rendert das jeweils offene Fenster (Artikelstamm, Import, Projektartikel, Artikel zuordnen)
 * und reagiert auf die Menübefehle `manageArticleLibrary`, `importArticles`, `manageProjectArticles`,
 * `updateArticlesFromLibrary`, `assignArticles`, `suggestArticle` und `swapArticle`. Andere Stellen öffnen Fenster über `openArticleLibrary`,
 * `openProjectArticles`, `openAssignArticle(owners)` (articlesUi.ts).
 */
export function ArticleHost(props: ArticleHostProps) {
  return (
    <SymbolCatalogContext value={props.catalog ?? null}>
      <ArticleWindows {...props} />
    </SymbolCatalogContext>
  );
}

function ArticleWindows({ api, adapter, selectedOwners, onError }: ArticleHostProps) {
  const { t } = useTranslation();
  /** Titel des Befehls, dem die Auswahl genau eines Betriebsmittels fehlt. */
  const [needsDevice, setNeedsDevice] = useState<string | null>(null);
  const request = useSyncExternalStore(articlesUi.subscribe, articlesUi.getSnapshot);

  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        const name: string = command;
        const known: readonly string[] = [...ArticleMenuCommands, ...ArticleFunctionMenuCommands];
        if (!known.includes(name)) return;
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
          case 'suggestArticle':
          case 'swapArticle': {
            if (adapter.state === null) break;
            const suggest = name === 'suggestArticle';
            const deviceId = singleDevice(selectedOwners?.() ?? []);
            if (deviceId === null) {
              setNeedsDevice(suggest ? 'articleMatch.suggestTitle' : 'articleMatch.swapTitle');
            } else if (suggest) openSuggest(deviceId);
            else openSwap(deviceId);
            break;
          }
          default:
            break;
        }
      }),
    [api, adapter, selectedOwners],
  );

  if (needsDevice !== null) {
    return (
      <Modal
        title={t(needsDevice)}
        testId="article-match-needs-device"
        onClose={() => {
          setNeedsDevice(null);
        }}
      >
        <p>{t('articleMatch.selectOne')}</p>
      </Modal>
    );
  }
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
    case 'suggest':
    case 'swap':
      return (
        <ArticleMatchDialog
          key={`${request.kind}/${request.deviceId}`}
          api={api}
          source={adapter}
          deviceId={request.deviceId}
          mode={request.kind}
          assignmentId={request.kind === 'swap' ? request.assignmentId : null}
          onClose={articlesUi.close}
          onError={onError}
        />
      );
  }
}
