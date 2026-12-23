import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LanguageSettings } from '@ecad/core/contracts';
import {
  addTarget,
  CommonLanguages,
  languageLabel,
  normalizeLanguageCode,
  removeTarget,
  setSource,
} from './languages';

export interface LanguageBarProps {
  readonly settings: LanguageSettings;
  readonly onChange: (next: LanguageSettings) => void;
}

const Other = '*';

/** Quellsprache und Zielsprachen des Projekts. */
export function LanguageBar({ settings, onChange }: LanguageBarProps) {
  const { t, i18n } = useTranslation();
  const [choice, setChoice] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const label = (language: string): string => languageLabel(language, i18n.language);
  const sources = CommonLanguages.includes(settings.source)
    ? CommonLanguages
    : [settings.source, ...CommonLanguages];
  const free = CommonLanguages.filter(
    (l) => l !== settings.source && !settings.targets.includes(l),
  );

  const add = (): void => {
    const language = choice === Other ? normalizeLanguageCode(code) : choice;
    if (language === null) {
      setError(t('translations.languages.invalidCode'));
      return;
    }
    if (language === '') return;
    const next = addTarget(settings, language);
    if (next === null) {
      setError(t('translations.languages.notAdded'));
      return;
    }
    setError(null);
    setChoice('');
    setCode('');
    onChange(next);
  };

  return (
    <div className="translation-languages">
      <label>
        <span>{t('translations.languages.source')}</span>
        <select
          data-testid="translation-source-language"
          value={settings.source}
          onChange={(event) => {
            onChange(setSource(settings, event.target.value));
          }}
        >
          {sources.map((l) => (
            <option key={l} value={l}>
              {label(l)}
            </option>
          ))}
        </select>
      </label>
      <span>{t('translations.languages.targets')}</span>
      {settings.targets.map((l) => (
        <span key={l} className="translation-chip" data-testid="translation-target">
          {label(l)}
          <button
            type="button"
            data-testid={`translation-remove-${l}`}
            aria-label={t('translations.languages.remove', { language: label(l) })}
            title={t('translations.languages.removeHint')}
            onClick={() => {
              onChange(removeTarget(settings, l));
            }}
          >
            ×
          </button>
        </span>
      ))}
      <select
        data-testid="translation-add-language"
        aria-label={t('translations.languages.add')}
        value={choice}
        onChange={(event) => {
          setChoice(event.target.value);
          setError(null);
        }}
      >
        <option value="">{t('translations.languages.choose')}</option>
        {free.map((l) => (
          <option key={l} value={l}>
            {label(l)}
          </option>
        ))}
        <option value={Other}>{t('translations.languages.other')}</option>
      </select>
      {choice === Other ? (
        <input
          data-testid="translation-language-code"
          aria-label={t('translations.languages.code')}
          placeholder={t('translations.languages.code')}
          value={code}
          maxLength={5}
          onChange={(event) => {
            setCode(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
      ) : null}
      <button type="button" data-testid="translation-add" disabled={choice === ''} onClick={add}>
        {t('translations.languages.add')}
      </button>
      {error === null ? null : (
        <span role="alert" className="translation-alert">
          {error}
        </span>
      )}
    </div>
  );
}
