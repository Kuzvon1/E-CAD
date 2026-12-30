/** Fenster „Symbolbibliotheken“: eigene importieren, weitergeben, entfernen; nicht geladene Dateien mit Grund. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  EcadError,
  EcadRendererApiM2,
  EcadUserLibraryApi,
  SymbolLibraryInfo,
} from '@ecad/core/contracts';
import { builtinLibraries } from '@ecad/symbols';
import { describeError } from '../errors';
import type { OutputHostProps } from '../output/outputHost';
import { Modal } from '../ui/Modal';
import { importUserLibrary } from './libraryImport';
import { reloadUserLibraries, type UserLibraryState } from './userLibraryStore';

export interface LibraryManagerProps {
  readonly api: EcadUserLibraryApi;
  /** `symbolLibrary.exportLibrary` zum Weitergeben. */
  readonly symbolApi: OutputHostProps['api'];
  readonly state: UserLibraryState;
  readonly onClose: () => void;
}

type Notice = { readonly kind: 'info' | 'error'; readonly text: string } | null;
type Info = Pick<SymbolLibraryInfo, 'libraryId' | 'name'>;

export function LibraryManager({ api, symbolApi, state, onClose }: LibraryManagerProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'de';
  const [notice, setNotice] = useState<Notice>(null);
  const [removing, setRemoving] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const symbolLibrary = (symbolApi as Partial<EcadRendererApiM2>).symbolLibrary;

  const fail = (error: EcadError): void => {
    if (error.code === 'CANCELLED') return;
    setNotice({
      kind: 'error',
      text: describeError(
        (key, params) => (params === undefined ? i18n.t(key) : i18n.t(key, params)),
        (key) => i18n.exists(key),
        error,
      ),
    });
  };
  const info = (text: string): void => {
    setNotice({ kind: 'info', text });
  };
  const run = async (task: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setNotice(null);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  const importFile = (): Promise<void> =>
    run(async () => {
      const result = await importUserLibrary(api);
      if (!result.ok) fail(result.error);
      else info(t('symbolLibrary.imported', { name: result.value.name[language] }));
    });

  const exportFile = (libraryId: string): Promise<void> =>
    run(async () => {
      if (symbolLibrary === undefined) return;
      const read = await api.getLibrary({ libraryId });
      if (!read.ok) {
        fail(read.error);
        return;
      }
      const result = await symbolLibrary.exportLibrary({ file: read.value });
      if (!result.ok) fail(result.error);
      else info(t('symbolLibrary.exported'));
    });

  const remove = (library: Info): Promise<void> =>
    run(async () => {
      setRemoving(null);
      const result = await api.removeLibrary({ libraryId: library.libraryId });
      await reloadUserLibraries(api);
      if (!result.ok) fail(result.error);
      else info(t('userLibraries.removed', { name: library.name[language] }));
    });

  const { libraries, invalidFiles } = state.listing;
  const loading = state.status !== 'ready';
  const reason = (code: string): string =>
    t(
      i18n.exists(`userLibraries.reason.${code}`)
        ? `userLibraries.reason.${code}`
        : 'userLibraries.reason.libraryInvalid',
    );

  return (
    <>
      <Modal title={t('userLibraries.title')} testId="library-manager" onClose={onClose} wide>
        <section>
          <h3 className="library-heading">{t('userLibraries.own')}</h3>
          {loading ? (
            <p className="hint" data-testid="library-loading">
              {t('userLibraries.loading')}
            </p>
          ) : null}
          {!loading && libraries.length === 0 ? (
            <p className="hint" data-testid="library-none">
              {t('userLibraries.none')}
            </p>
          ) : null}
          <ul className="library-list">
            {libraries.map((library) => (
              <li
                key={library.libraryId}
                data-testid="library-entry"
                data-library-id={library.libraryId}
              >
                <span className="library-entry-name">
                  <strong>{library.name[language]}</strong>
                  <span className="hint">
                    {t('userLibraries.details', {
                      version: library.version,
                      count: library.symbolCount,
                    })}{' '}
                    · {library.libraryId}
                  </span>
                </span>
                <button
                  type="button"
                  data-testid="library-export"
                  disabled={busy || symbolLibrary === undefined}
                  onClick={() => void exportFile(library.libraryId)}
                >
                  {t('symbolEditor.export')}
                </button>
                <button
                  type="button"
                  data-testid="library-remove"
                  disabled={busy}
                  onClick={() => {
                    setRemoving(library);
                  }}
                >
                  {t('userLibraries.removeShort')}
                </button>
              </li>
            ))}
          </ul>
        </section>
        {invalidFiles.length === 0 ? null : (
          <section>
            <h3 className="library-heading">{t('userLibraries.problems')}</h3>
            <ul className="library-problems">
              {invalidFiles.map((file) => (
                <li key={file.fileName} data-testid="library-invalid">
                  <strong>{t('userLibraries.invalid', { fileName: file.fileName })}</strong>
                  <span className="hint">{reason(file.reason)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h3 className="library-heading">{t('userLibraries.builtin')}</h3>
          <ul className="library-builtin">
            {builtinLibraries.map((library) => (
              <li key={library.libraryId}>
                <span>{library.name[language]}</span>
                <span className="hint">
                  {t('userLibraries.details', {
                    version: library.version,
                    count: library.symbols.length,
                  })}
                </span>
              </li>
            ))}
          </ul>
        </section>
        {notice === null ? null : (
          <p
            className={notice.kind === 'error' ? 'modal-error' : 'library-info'}
            role="status"
            data-testid="library-message"
          >
            {notice.text}
          </p>
        )}
        <div>
          <button
            type="button"
            data-testid="library-import"
            disabled={busy}
            onClick={() => void importFile()}
          >
            {t('userLibraries.import')}
          </button>
        </div>
      </Modal>
      {removing === null ? null : (
        <Modal
          title={t('userLibraries.remove')}
          testId="library-remove-confirm"
          onClose={() => {
            setRemoving(null);
          }}
          onSubmit={() => void remove(removing)}
          submitLabel={t('userLibraries.removeShort')}
        >
          <p className="library-text">
            {t('userLibraries.removeQuestion', { name: removing.name[language] })}
          </p>
          <p className="hint library-text">{t('userLibraries.removeHint')}</p>
        </Modal>
      )}
    </>
  );
}
