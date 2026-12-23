import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LanguageCode, TranslatableTextKind } from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import { languageLabel } from './languages';
import type { TableRow } from './tableModel';

export interface TranslationExceptionDialogProps {
  readonly entry: TableRow;
  readonly languages: readonly LanguageCode[];
  /** `false`: nicht gespeichert, der Dialog bleibt offen. */
  readonly onSave: (
    kind: TranslatableTextKind,
    texts: readonly (readonly [LanguageCode, string])[],
  ) => boolean;
  readonly error: string | null;
  readonly onClose: () => void;
}

/** Eigene Übersetzung eines Textes für eine Textart („Ein“ am Taster anders als im Artikeltext). */
export function TranslationExceptionDialog(props: TranslationExceptionDialogProps) {
  const { t, i18n } = useTranslation();
  const { row } = props.entry;
  const [kind, setKind] = useState<TranslatableTextKind | undefined>(row.kinds[0]);
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>({});
  const filled = props.languages.flatMap((l) => {
    const text = texts[l] ?? '';
    return text === '' ? [] : [[l, text] as const];
  });

  return (
    <Modal
      title={t('translations.exceptionDialog.title')}
      testId="translation-exception-dialog"
      onClose={props.onClose}
      onSubmit={() => {
        if (kind !== undefined && filled.length > 0 && props.onSave(kind, filled)) props.onClose();
      }}
      submitDisabled={filled.length === 0}
      error={props.error}
    >
      <p className="translation-quote">{row.source}</p>
      <p className="hint">{t('translations.exceptionDialog.hint')}</p>
      <Field label={t('translations.exceptionDialog.kind')}>
        <select
          data-testid="translation-exception-kind"
          value={kind}
          onChange={(event) => {
            setKind(row.kinds.find((k) => k === event.target.value));
          }}
        >
          {row.kinds.map((k) => (
            <option key={k} value={k}>
              {t(`translations.scope.${k}`)}
            </option>
          ))}
        </select>
      </Field>
      {props.languages.map((language) => (
        <Field key={language} label={languageLabel(language, i18n.language)}>
          <textarea
            data-testid="translation-exception-text"
            data-language={language}
            lang={language}
            rows={2}
            maxLength={props.entry.maxLength}
            value={texts[language] ?? ''}
            placeholder={
              row.texts[language] === undefined
                ? undefined
                : t('translations.inherited', { text: row.texts[language] })
            }
            onChange={(event) => {
              setTexts({ ...texts, [language]: event.target.value });
            }}
          />
        </Field>
      ))}
    </Modal>
  );
}
