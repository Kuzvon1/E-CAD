import { useEffect, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createRendererI18n } from '../i18n';
import type { Book } from './book';
import { ManualLanguageKey, readLanguage } from './language';
import { ManualView } from './ManualView';

export function ManualApp({
  book,
  images,
}: {
  readonly book: Book;
  readonly images: ReadonlyMap<string, string>;
}) {
  const [language, setLanguage] = useState(readLanguage);
  const [i18n] = useState(() => createRendererI18n(language));

  useEffect(() => {
    void i18n.changeLanguage(language);
  }, [i18n, language]);

  // Das Programm wechselt die Sprache, während das Handbuch offen ist.
  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.key === ManualLanguageKey) setLanguage(readLanguage());
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return (
    <I18nextProvider i18n={i18n}>
      <ManualView book={book} images={images} language={language} onLanguage={setLanguage} />
    </I18nextProvider>
  );
}
