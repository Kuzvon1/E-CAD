import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PluginLimits,
  type EcadError,
  type EcadExtensionApi,
  type PluginPermission,
  type UserScript,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import { ScriptExamples } from './examples';
import { PluginOutputList } from './PluginOutput';
import type { PluginRunnerState } from './runner';
import './plugins.css';

export interface ScriptsWindowProps {
  readonly api: EcadExtensionApi;
  readonly describe: (error: EcadError) => string;
  readonly canRun: boolean;
  readonly runner: PluginRunnerState;
  /** Zuletzt ausgeführtes Skript: beim Öffnen wieder zeigen. */
  readonly initialId: string | null;
  readonly onRun: (script: UserScript) => Promise<EcadError | null>;
  readonly onStop: (instanceId: string) => void;
  readonly onClose: () => void;
}

type ScriptInfo = Omit<UserScript, 'code'>;

const newScript = (): UserScript => ({
  id: crypto.randomUUID(),
  name: '',
  code: '',
  permissions: ['document:read'],
});

/** Fenster „Skripte“: Liste, Beispiele, Text, Rechte, Ausführen, Ausgabe mit Fehlerzeile. */
export function ScriptsWindow(props: ScriptsWindowProps) {
  const { api, describe } = props;
  const { t } = useTranslation();
  const [list, setList] = useState<readonly ScriptInfo[]>([]);
  const [script, setScript] = useState<UserScript>(newScript);
  const [saved, setSaved] = useState<UserScript | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Aktion, die ungespeicherte Änderungen verwerfen würde; ein zweiter Klick führt sie aus. */
  const [discard, setDiscard] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const dirty =
    saved === null
      ? script.code !== '' && !ScriptExamples.some((e) => e.code === script.code)
      : saved.code !== script.code || saved.name !== script.name;

  const { initialId } = props;
  useEffect(() => {
    if (initialId === null) return;
    void api.getScript({ id: initialId }).then((result) => {
      if (!result.ok) return;
      setScript(result.value);
      setSaved(result.value);
    });
  }, [api, initialId]);

  const reload = useCallback(async (): Promise<void> => {
    const result = await api.listScripts(undefined);
    if (result.ok) setList(result.value);
    else setError(describe(result.error));
  }, [api, describe]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Liste beim Öffnen laden
    void reload();
  }, [reload]);

  /** `true`, wenn die Aktion weiterlaufen darf. */
  const mayDiscard = (action: string): boolean => {
    if (!dirty || discard === action) {
      setDiscard(null);
      return true;
    }
    setDiscard(action);
    return false;
  };

  const show = (next: UserScript, stored: UserScript | null, note: string | null): void => {
    setScript(next);
    setSaved(stored);
    setHint(note);
    setError(null);
    setConfirmDelete(false);
  };

  const open = async (id: string): Promise<void> => {
    if (!mayDiscard(`open:${id}`)) return;
    const result = await api.getScript({ id });
    if (result.ok) show(result.value, result.value, null);
    else setError(describe(result.error));
  };

  const loadExample = async (key: string): Promise<void> => {
    const example = ScriptExamples.find((e) => e.key === key);
    if (example === undefined || !mayDiscard(`example:${key}`)) return;
    const name = t(`scripts.examples.${example.key}.name`);
    const note = t(`scripts.examples.${example.key}.hint`);
    // Schon unverändert gespeichert: dieses öffnen, statt ein zweites anzulegen.
    const same = list.find((s) => s.name === name);
    if (same !== undefined) {
      const stored = await api.getScript({ id: same.id });
      if (stored.ok && stored.value.code === example.code) {
        show(stored.value, stored.value, note);
        return;
      }
    }
    show({ ...newScript(), name, code: example.code }, null, note);
  };

  const save = async (): Promise<boolean> => {
    setError(null);
    const stored = {
      ...script,
      name: script.name.trim() === '' ? t('scripts.unnamed') : script.name.trim(),
    };
    const result = await api.saveScript({ script: stored });
    if (!result.ok) {
      setError(describe(result.error));
      return false;
    }
    setScript(stored);
    setSaved(stored);
    setDiscard(null);
    await reload();
    return true;
  };

  const run = async (): Promise<void> => {
    if (!(await save())) return;
    const failure = await props.onRun({
      ...script,
      name: script.name.trim() === '' ? t('scripts.unnamed') : script.name.trim(),
    });
    if (failure !== null) setError(describe(failure));
  };

  const remove = async (): Promise<void> => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const result = await api.deleteScript({ id: script.id });
    if (!result.ok) {
      setError(describe(result.error));
      return;
    }
    show(newScript(), null, null);
    await reload();
  };

  const toggle = (permission: PluginPermission, on: boolean): void => {
    setScript((s) => ({
      ...s,
      permissions: on
        ? [...s.permissions.filter((p) => p !== permission), permission]
        : s.permissions.filter((p) => p !== permission),
    }));
  };

  // Rechte zählen beim Speichern mit; nur geänderter Text und Name gelten als „nicht gespeichert“.
  const running = props.runner.runs.filter((r) => r.source === 'script' && r.running);
  const names = new Set([script.name.trim(), t('scripts.unnamed')]);
  const output = props.runner.output.filter((o) => names.has(o.name));

  return (
    <Modal
      title={t('scripts.title')}
      testId="scripts-window"
      wide
      onClose={() => {
        if (mayDiscard('close')) props.onClose();
      }}
      error={discard === null ? error : t('scripts.unsaved')}
    >
      <p className="hint">{t('scripts.intro')}</p>
      <div className="script-window">
        <div>
          <Field label={t('scripts.example')}>
            <select
              data-testid="script-example"
              autoFocus
              value=""
              onChange={(e) => {
                void loadExample(e.target.value);
              }}
            >
              <option value="">{t('scripts.chooseExample')}</option>
              {ScriptExamples.map((e) => (
                <option key={e.key} value={e.key}>
                  {t(`scripts.examples.${e.key}.name`)}
                </option>
              ))}
            </select>
          </Field>
          <span className="plugin-meta">{t('scripts.saved')}</span>
          <ul className="script-list" data-testid="script-list">
            {list.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className={`tree-row${s.id === script.id ? ' selected' : ''}`}
                  data-testid="script-item"
                  onClick={() => void open(s.id)}
                >
                  {s.name}
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            data-testid="script-new"
            onClick={() => {
              if (mayDiscard('new')) show(newScript(), null, null);
            }}
          >
            {t('scripts.new')}
          </button>
        </div>
        <div>
          <Field label={t('scripts.name')}>
            <input
              data-testid="script-name"
              value={script.name}
              maxLength={100}
              onChange={(e) => {
                const name = e.target.value;
                setScript((s) => ({ ...s, name }));
              }}
            />
          </Field>
          {hint === null ? null : (
            <p className="hint" data-testid="script-hint">
              {hint}
            </p>
          )}
          <textarea
            className="script-code"
            data-testid="script-code"
            data-escape-local=""
            aria-label={t('scripts.code')}
            spellCheck={false}
            value={script.code}
            maxLength={PluginLimits.codeMaxBytes}
            onChange={(e) => {
              const code = e.target.value;
              setScript((s) => ({ ...s, code }));
            }}
          />
          <div className="plugin-row">
            <label className="plugin-row">
              <input
                type="checkbox"
                data-testid="script-read"
                checked={script.permissions.includes('document:read')}
                onChange={(e) => {
                  toggle('document:read', e.target.checked);
                }}
              />
              {t('scripts.mayRead')}
            </label>
            <label className="plugin-row">
              <input
                type="checkbox"
                data-testid="script-write"
                checked={script.permissions.includes('document:write')}
                onChange={(e) => {
                  toggle('document:write', e.target.checked);
                }}
              />
              {t('scripts.mayWrite')}
            </label>
            <span className="spacer" />
            <button type="button" data-testid="script-delete" onClick={() => void remove()}>
              {t(confirmDelete ? 'scripts.confirmDelete' : 'scripts.delete')}
            </button>
            <button type="button" data-testid="script-save" onClick={() => void save()}>
              {t('scripts.save')}
            </button>
            {running.length > 0 ? (
              <button
                type="button"
                data-testid="script-stop"
                onClick={() => {
                  for (const r of running) props.onStop(r.instanceId);
                }}
              >
                {t('plugins.output.stop')}
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                data-testid="script-run"
                disabled={!props.canRun || script.code.trim() === ''}
                onClick={() => void run()}
              >
                {t('scripts.run')}
              </button>
            )}
          </div>
          <PluginOutputList entries={output} testId="script-output" />
        </div>
      </div>
    </Modal>
  );
}
