import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { DefaultLanguage } from '@ecad/core/contracts';
import { App } from './App';
import { createRendererI18n } from './i18n';
import { installManualKey } from './manual/f1';
import { rememberLanguage } from './manual/language';
import { setRuleTextLanguage } from './ruleCheck/ruleCheckView';
import './styles.css';

async function bootstrap(): Promise<void> {
  const api = window.ecad;
  const settings = await api.settings.get();
  const i18n = createRendererI18n(settings.ok ? settings.value.language : DefaultLanguage);
  rememberLanguage(i18n.language);
  i18n.on('languageChanged', rememberLanguage);
  // Meldungstexte werden je Sprache nur einmal übersetzt.
  setRuleTextLanguage(i18n.language);
  i18n.on('languageChanged', setRuleTextLanguage);

  installManualKey((topic) => {
    void api.help.openManual({ topic });
  });

  const logError = (message: string, cause: unknown): void => {
    api.log.write('error', message, { cause: String(cause) });
  };
  window.addEventListener('error', (event) => {
    logError('window error', event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    logError('unhandled rejection', event.reason);
  });

  const container = document.getElementById('root');
  if (container === null) throw new Error('root element missing');
  createRoot(container).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <App api={api} />
      </I18nextProvider>
    </StrictMode>,
  );
}

void bootstrap();
