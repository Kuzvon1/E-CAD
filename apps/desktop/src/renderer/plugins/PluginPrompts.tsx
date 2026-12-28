import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Modal } from '../ui/Modal';
import type { PluginPrompt } from './runner';
import './plugins.css';

export interface PluginPromptsProps {
  readonly prompts: readonly PluginPrompt[];
  readonly onAnswer: (promptId: number, values: Readonly<Record<string, string>> | null) => void;
  /** Befehl beenden: Ein Plugin darf den Anwender nicht mit Fenstern festhalten. */
  readonly onStop: (instanceId: string) => void;
}

/** Meldungen und Formulare von Plugins: immer unter dem Namen des Plugins, alles reiner Text. */
export function PluginPrompts({ prompts, onAnswer, onStop }: PluginPromptsProps) {
  const first = prompts[0];
  return first === undefined ? null : (
    <Prompt key={first.id} prompt={first} onAnswer={onAnswer} onStop={onStop} />
  );
}

function Prompt({
  prompt,
  onAnswer,
  onStop,
}: {
  readonly prompt: PluginPrompt;
  readonly onAnswer: PluginPromptsProps['onAnswer'];
  readonly onStop: PluginPromptsProps['onStop'];
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, string>>(() =>
    prompt.kind === 'form'
      ? Object.fromEntries(
          prompt.fields.map((f) => [
            f.key,
            f.defaultValue ??
              (f.type === 'checkbox' ? 'false' : f.type === 'choice' ? (f.choices?.[0] ?? '') : ''),
          ]),
        )
      : {},
  );
  const title = t(`plugins.prompt.${prompt.source}`, { name: prompt.name.slice(0, 80) });
  const stop = (
    <button
      type="button"
      data-testid="plugin-prompt-stop"
      onClick={() => {
        onStop(prompt.instanceId);
      }}
    >
      {t(`plugins.prompt.stop.${prompt.source}`)}
    </button>
  );
  if (prompt.kind === 'message') {
    return (
      <Modal
        title={title}
        testId="plugin-message"
        pluginPassive
        onClose={() => {
          onAnswer(prompt.id, null);
        }}
      >
        <p className="plugin-text">{prompt.text}</p>
        <div className="plugin-row">{stop}</div>
      </Modal>
    );
  }
  const change = (key: string, value: string): void => {
    setValues((old) => ({ ...old, [key]: value }));
  };
  return (
    <Modal
      title={title}
      testId="plugin-form"
      pluginPassive
      onClose={() => {
        onAnswer(prompt.id, null);
      }}
      onSubmit={() => {
        onAnswer(prompt.id, values);
      }}
    >
      {prompt.title === '' ? null : <p className="plugin-text">{prompt.title}</p>}
      {prompt.fields.map((f, i) => (
        <Field key={f.key} label={f.label}>
          {f.type === 'choice' ? (
            <select
              data-testid={`plugin-field-${f.key}`}
              autoFocus={i === 0}
              value={values[f.key] ?? ''}
              onChange={(e) => {
                change(f.key, e.target.value);
              }}
            >
              {(f.choices ?? []).map((choice, j) => (
                <option key={j} value={choice}>
                  {choice}
                </option>
              ))}
            </select>
          ) : f.type === 'checkbox' ? (
            <input
              type="checkbox"
              data-testid={`plugin-field-${f.key}`}
              autoFocus={i === 0}
              checked={values[f.key] === 'true'}
              onChange={(e) => {
                change(f.key, e.target.checked ? 'true' : 'false');
              }}
            />
          ) : (
            <input
              type={f.type === 'number' ? 'number' : 'text'}
              step="any"
              data-testid={`plugin-field-${f.key}`}
              autoFocus={i === 0}
              value={values[f.key] ?? ''}
              maxLength={2000}
              onChange={(e) => {
                change(f.key, e.target.value);
              }}
            />
          )}
        </Field>
      ))}
      <div className="plugin-row">{stop}</div>
    </Modal>
  );
}
