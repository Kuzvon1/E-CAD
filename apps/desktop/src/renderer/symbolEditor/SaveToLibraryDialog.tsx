/** Symbol in eine eigene Bibliothek speichern (ADR 0097): vorhandene wählen oder neue anlegen. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  Coord,
  EcadError,
  EcadUserLibraryApi,
  SymbolDefinition,
  SymbolLibraryFile,
} from '@ecad/core/contracts';
import {
  BuiltinLibraryIds,
  newUserLibrary,
  putSymbolIntoLibrary,
  userLibraryId,
} from '@ecad/symbols';
import {
  getUserLibraries,
  reloadUserLibraries,
  subscribeUserLibraries,
} from '../libraries/userLibraryStore';
import { Field, Modal } from '../ui/Modal';

export interface SaveToLibraryDialogProps {
  readonly api: EcadUserLibraryApi;
  readonly symbol: SymbolDefinition;
  readonly connectionGrid: Coord;
  readonly language: 'de' | 'en';
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
  /** Gespeichert; `message` nennt Bibliothek und Version. */
  readonly onSaved: (message: string) => void;
}

const NewTarget = '';

export function SaveToLibraryDialog(props: SaveToLibraryDialogProps) {
  const { api, symbol, language } = props;
  const { t } = useTranslation();
  const state = useSyncExternalStore(subscribeUserLibraries, getUserLibraries);
  /** `null`: noch nicht gewählt, es gilt die erste vorhandene. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [name, setName] = useState('');
  /** Bibliothek, für die das Ersetzen des Symbols erfragt wird. */
  const [clash, setClash] = useState<SymbolLibraryFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  useEffect(() => {
    void reloadUserLibraries(api);
  }, [api]);

  const { libraries } = state.listing;
  const target = chosen ?? libraries[0]?.libraryId ?? NewTarget;
  const ready = state.status === 'ready' && !busy;

  const write = async (): Promise<void> => {
    let file: SymbolLibraryFile;
    let checksum: string | null = null;
    const replace = clash?.libraryId === target;
    if (target === NewTarget) {
      const taken = new Set([...BuiltinLibraryIds, ...libraries.map((l) => l.libraryId)]);
      const title = name.trim();
      file = newUserLibrary(userLibraryId(title, taken), title, props.connectionGrid);
    } else {
      const read = await api.getLibrary({ libraryId: target });
      if (!read.ok) {
        setError(props.describe(read.error));
        return;
      }
      file = read.value;
      checksum = libraries.find((l) => l.libraryId === target)?.checksum ?? null;
    }
    if (!replace && file.symbols.some((s) => s.key === symbol.key)) {
      setClash(file);
      return;
    }
    const next = putSymbolIntoLibrary(file, symbol, { replace });
    if (!next.ok) {
      setError(props.describe(next.error));
      return;
    }
    // Eine neue Bibliothek beginnt bei 1.0.0.
    const stored = target === NewTarget ? { ...next.value, version: '1.0.0' } : next.value;
    const result = await api.storeLibrary({ file: stored, expectedChecksum: checksum });
    await reloadUserLibraries(api);
    if (!result.ok) {
      setClash(null);
      setError(props.describe(result.error));
      return;
    }
    props.onSaved(
      t('userLibraries.saved', { library: stored.name[language], version: stored.version }),
    );
  };

  const submit = (): void => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    void write().finally(() => {
      running.current = false;
      setBusy(false);
    });
  };

  const asking = clash?.libraryId === target;

  return (
    <Modal
      title={t('userLibraries.saveTo')}
      testId="save-to-library"
      onClose={props.onClose}
      onSubmit={submit}
      submitLabel={asking ? t('userLibraries.replaceButton') : t('userLibraries.save')}
      submitDisabled={!ready || (target === NewTarget && name.trim() === '')}
      error={error}
    >
      <Field label={t('userLibraries.targetLabel')}>
        <select
          data-testid="save-library-target"
          value={target}
          disabled={state.status !== 'ready'}
          onChange={(event) => {
            setChosen(event.target.value);
            setClash(null);
            setError(null);
          }}
        >
          {libraries.map((library) => (
            <option key={library.libraryId} value={library.libraryId}>
              {library.name[language]} ({library.version})
            </option>
          ))}
          <option value={NewTarget}>{t('userLibraries.newLibrary')}</option>
        </select>
      </Field>
      {state.status !== 'ready' ? <p className="hint">{t('userLibraries.loading')}</p> : null}
      {target === NewTarget ? (
        <Field label={t('userLibraries.newName')}>
          <input
            data-testid="save-library-name"
            value={name}
            maxLength={100}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
      ) : null}
      {asking ? (
        <p className="library-text" role="alert" data-testid="save-library-clash">
          {t('userLibraries.keyExists', { library: clash.name[language], key: symbol.key })}
        </p>
      ) : null}
    </Modal>
  );
}
