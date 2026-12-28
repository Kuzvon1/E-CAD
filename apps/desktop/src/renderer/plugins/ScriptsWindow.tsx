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
import { loadDrafts, rememberScript, type ScriptDraft } from './scriptDrafts';
import type { PluginRunnerState } from './runner';
import './plugins.css';

export interface ScriptsWindowProps {
  readonly api: EcadExtensionApi;
  readonly describe: (error: EcadError) => string;
  readonly canRun: boolean;
  readonly runner: PluginRunnerState;
  readonly onRun: (script: UserScript) => Promise<EcadError | null>;
  readonly onStop: (instanceId: string) => void;
  readonly onClose: () => void;
}

type ScriptInfo = Omit<UserScript, 'code'>;

/** Gibt es etwas, das beim Verwerfen verloren ginge? Ein unverändertes Beispiel zählt nicht. */
function isDirty({ script, base }: ScriptDraft): boolean {
  if (base === null) {
    return script.code !== '' && !ScriptExamples.some((e) => e.code === script.code);
  }
  return (
    base.code !== script.code ||
    base.name !== script.name ||
    base.permissions.join() !== script.permissions.join()
  );
}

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
  // Beim Öffnen das zuletzt gezeigte Skript, mit dem nicht gespeicherten Stand.
  const [current, setCurrent] = useState<ScriptDraft>(() => {
    const { drafts, lastId } = loadDrafts();
    return (lastId === null ? undefined : drafts[lastId]) ?? { script: newScript(), base: null };
  });
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { script, base } = current;
  const setScript = (update: (s: UserScript) => UserScript): void => {
    setCurrent((c) => ({ ...c, script: update(c.script) }));
  };

  const dirty = isDirty(current);

  // Jede Änderung sofort merken: Das Fenster kann jederzeit verschwinden. Das leere Fenster beim Öffnen
  // zählt nicht, sonst wäre vergessen, was zuletzt gezeigt wurde.
  useEffect(() => {
    if (current.base !== null || current.script.code !== '') rememberScript(current, dirty);
  }, [current, dirty]);
  /** Entwürfe einschließlich des gerade gezeigten. */
  const drafts: Readonly<Record<string, ScriptDraft>> = Object.fromEntries(
    Object.entries({ ...loadDrafts().drafts, [script.id]: current }).filter(
      ([id]) => dirty || id !== script.id,
    ),
  );

  const reload = useCallback(async (): Promise<void> => {
    const result = await api.listScripts(undefined);
    if (result.ok) setList(result.value);
    else setError(describe(result.error));
  }, [api, describe]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Liste beim Öffnen laden
    void reload();
  }, [reload]);

  // Gespeichert, aber ohne Entwurf zuletzt gezeigt: aus der Ablage holen.
  useEffect(() => {
    const { drafts, lastId } = loadDrafts();
    if (lastId === null || drafts[lastId] !== undefined) return;
    void api.getScript({ id: lastId }).then((result) => {
      if (result.ok) setCurrent({ script: result.value, base: result.value });
    });
  }, [api]);

  const show = (next: ScriptDraft, note: string | null): void => {
    setCurrent(next);
    setHint(note);
    setError(null);
    setConfirmDelete(false);
  };

  const open = async (id: string): Promise<void> => {
    const draft = drafts[id];
    if (draft !== undefined) {
      show(draft, null);
      return;
    }
    const result = await api.getScript({ id });
    if (result.ok) show({ script: result.value, base: result.value }, null);
    else setError(describe(result.error));
  };

  const loadExample = async (key: string): Promise<void> => {
    const example = ScriptExamples.find((e) => e.key === key);
    if (example === undefined) return;
    const name = t(`scripts.examples.${example.key}.name`);
    const note = t(`scripts.examples.${example.key}.hint`);
    const named = list.filter((s) => s.name === name);
    // Gibt es dazu nicht gespeicherten Text, wird er gezeigt, nie überschrieben.
    const draft = named.map((s) => drafts[s.id]).find((d) => d !== undefined);
    if (draft !== undefined) {
      show(draft, note);
      return;
    }
    // Schon unverändert gespeichert: dieses öffnen, statt ein zweites anzulegen.
    const [same] = named;
    if (same !== undefined) {
      const stored = await api.getScript({ id: same.id });
      if (stored.ok && stored.value.code === example.code) {
        show({ script: stored.value, base: stored.value }, note);
        return;
      }
    }
    show({ script: { ...newScript(), name, code: example.code }, base: null }, note);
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
    setCurrent({ script: stored, base: stored });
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
    // Ein nie gespeichertes Skript gibt es nur als Entwurf.
    const result = base === null ? null : await api.deleteScript({ id: script.id });
    // Fehlt die Datei schon, bleibt nur der Entwurf zu entfernen.
    if (result?.ok === false && result.error.params?.['reason'] !== 'scriptUnknown') {
      setError(describe(result.error));
      return;
    }
    rememberScript({ script, base: script }, false);
    show({ script: newScript(), base: null }, null);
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

  const unsaved = Object.values(drafts)
    .filter((d) => !list.some((s) => s.id === d.script.id))
    .map((d) => d.script);
  const entries = [...list, ...unsaved];
  const running = props.runner.runs.filter((r) => r.source === 'script' && r.running);
  const names = new Set([script.name.trim(), t('scripts.unnamed')]);
  const output = props.runner.output.filter((o) => names.has(o.name));

  return (
    <Modal
      title={t('scripts.title')}
      testId="scripts-window"
      pluginPassive
      wide
      onClose={props.onClose}
      error={error}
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
            {entries.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className={`tree-row${s.id === script.id ? ' selected' : ''}`}
                  data-testid="script-item"
                  onClick={() => void open(s.id)}
                >
                  {s.name === '' ? t('scripts.unnamed') : s.name}
                  {drafts[s.id] === undefined ? null : (
                    <span className="badge">{t('scripts.unsavedMark')}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            data-testid="script-new"
            onClick={() => {
              show({ script: newScript(), base: null }, null);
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
