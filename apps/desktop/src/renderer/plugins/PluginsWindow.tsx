import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EcadError, EcadExtensionApi, EcadResult, PluginInfo } from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import './plugins.css';

export interface PluginsWindowProps {
  readonly api: EcadExtensionApi;
  readonly describe: (error: EcadError) => string;
  /** Ohne offenes Projekt lässt sich nichts ausführen. */
  readonly canRun: boolean;
  readonly onRun: (plugin: PluginInfo, commandId: string) => void;
  readonly onClose: () => void;
}

/** Fenster „Erweiterungen“: installieren, ein- und ausschalten, entfernen, Befehle ausführen. */
export function PluginsWindow(props: PluginsWindowProps) {
  const { api, describe } = props;
  const { t } = useTranslation();
  const [plugins, setPlugins] = useState<readonly PluginInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    const result = await api.listPlugins(undefined);
    if (result.ok) setPlugins(result.value);
    else setError(describe(result.error));
  }, [api, describe]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Liste beim Öffnen laden
    void reload();
  }, [reload]);

  const act = async (call: Promise<EcadResult<unknown>>): Promise<void> => {
    setError(null);
    setConfirmRemove(null);
    const result = await call;
    if (!result.ok && result.error.code !== 'CANCELLED') setError(describe(result.error));
    await reload();
  };

  return (
    <Modal
      title={t('plugins.window.title')}
      testId="plugins-window"
      pluginPassive
      wide
      onClose={props.onClose}
      error={error}
    >
      <p className="hint">{t('plugins.window.intro')}</p>
      <div className="plugin-row">
        <button
          type="button"
          data-testid="plugin-install"
          autoFocus
          onClick={() => void act(api.installPlugin(undefined))}
        >
          {t('plugins.window.install')}
        </button>
        <span className="spacer" />
        <button
          type="button"
          data-testid="plugin-save-types"
          title={t('plugins.window.typesHint')}
          onClick={() => void act(api.savePluginTypes(undefined))}
        >
          {t('plugins.window.types')}
        </button>
      </div>
      {plugins?.length === 0 ? <p className="hint">{t('plugins.window.empty')}</p> : null}
      <ul className="plugin-list">
        {(plugins ?? []).map((p) => {
          const { manifest } = p;
          const usable = p.enabled && !p.changed;
          return (
            <li
              key={manifest.id}
              className="plugin-item"
              data-testid="plugin-item"
              data-plugin={manifest.id}
            >
              <header>
                <strong className="plugin-name">{manifest.name}</strong>
                {p.enabled ? null : <span className="badge">{t('plugins.window.off')}</span>}
                {p.changed ? (
                  <span className="badge newer">{t('plugins.window.changed')}</span>
                ) : null}
              </header>
              <p className="plugin-meta">
                {t('plugins.window.meta', {
                  version: manifest.version,
                  author: manifest.author === '' ? '–' : manifest.author,
                })}
              </p>
              <p>{manifest.description}</p>
              <p className="plugin-meta" data-testid="plugin-rights">
                {t('plugins.window.rights')}{' '}
                {manifest.permissions.length === 0
                  ? t('plugins.permissions.none')
                  : manifest.permissions
                      .map((right) =>
                        t(`plugins.permissions.${right === 'document:read' ? 'read' : 'write'}`),
                      )
                      .join(', ')}
              </p>
              <div className="plugin-row">
                {manifest.commands.map((command) => (
                  <button
                    key={command.id}
                    type="button"
                    className="primary"
                    data-testid="plugin-command"
                    data-command={command.id}
                    disabled={!usable || !props.canRun}
                    onClick={() => {
                      props.onRun(p, command.id);
                    }}
                  >
                    {command.title}
                  </button>
                ))}
                <span className="spacer" />
                <button
                  type="button"
                  data-testid="plugin-enable"
                  onClick={() =>
                    void act(api.setPluginEnabled({ id: manifest.id, enabled: !p.enabled }))
                  }
                >
                  {t(p.enabled ? 'plugins.window.disable' : 'plugins.window.enable')}
                </button>
                <button
                  type="button"
                  data-testid="plugin-remove"
                  onClick={() => {
                    if (confirmRemove !== manifest.id) setConfirmRemove(manifest.id);
                    else void act(api.removePlugin({ id: manifest.id }));
                  }}
                >
                  {t(
                    confirmRemove === manifest.id
                      ? 'plugins.window.confirmRemove'
                      : 'plugins.window.remove',
                  )}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
