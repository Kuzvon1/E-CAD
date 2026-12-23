import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocumentState, LanguageCode, ProjectInfo } from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import { OutputLanguageSelect } from './OutputLanguageSelect';

export interface OutputLanguageDialogProps {
  readonly title: string;
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo;
  readonly onSubmit: (language: LanguageCode) => void;
  readonly onClose: () => void;
}

/** Sprachwahl vor Exporten, die sonst ohne Rückfrage liefen. */
export function OutputLanguageDialog(props: OutputLanguageDialogProps) {
  const { t } = useTranslation();
  const [language, setLanguage] = useState(props.state.settings.languages.source);
  return (
    <Modal
      title={props.title}
      testId="output-language-dialog"
      onClose={props.onClose}
      onSubmit={() => {
        props.onSubmit(language);
      }}
      submitLabel={t('translations.output.submit')}
    >
      <OutputLanguageSelect
        state={props.state}
        projectInfo={props.projectInfo}
        value={language}
        onChange={setLanguage}
      />
    </Modal>
  );
}
