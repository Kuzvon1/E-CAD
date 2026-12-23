import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocumentState, LanguageCode, ProjectInfo } from '@ecad/core/contracts';
import { Field } from '../ui/Modal';
import { languageLabel } from './languages';
import { checkOutputLanguage, outputLanguages } from './outputLanguage';
import './translations.css';

export interface OutputLanguageSelectProps {
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo;
  readonly value: LanguageCode;
  readonly onChange: (language: LanguageCode) => void;
}

/** Mehr Zeichen nennt der Hinweis nicht. */
const ShownCharacters = 12;

/** Sprachwahl der Ausgabe mit Hinweis auf fehlende Übersetzungen und Zeichen ohne Schrift. */
export function OutputLanguageSelect(props: OutputLanguageSelectProps) {
  const { t, i18n } = useTranslation();
  const { state, projectInfo, value } = props;
  const check = useMemo(
    () => checkOutputLanguage(state, projectInfo, value),
    [state, projectInfo, value],
  );
  const { source } = state.settings.languages;
  return (
    <>
      <Field label={t('translations.output.label')}>
        <select
          data-testid="output-language"
          value={value}
          onChange={(event) => {
            props.onChange(event.target.value);
          }}
        >
          {outputLanguages(state.settings.languages).map((l) => (
            <option key={l} value={l}>
              {l === source
                ? t('translations.output.source', { language: languageLabel(l, i18n.language) })
                : languageLabel(l, i18n.language)}
            </option>
          ))}
        </select>
      </Field>
      {check.missingCount === 0 ? null : (
        <p className="hint" data-testid="output-language-missing">
          {t('translations.output.missing', { total: check.missingCount })}
        </p>
      )}
      {check.missingGlyphs.length === 0 ? null : (
        <p className="translation-alert" data-testid="output-language-glyphs">
          {t('translations.output.glyphs', {
            characters: check.missingGlyphs.slice(0, ShownCharacters).join(' '),
            total: check.missingGlyphs.length,
          })}
        </p>
      )}
    </>
  );
}
