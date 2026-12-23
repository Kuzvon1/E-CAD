import { useEffect, useState } from 'react';
import type { EcadQualityApi, EcadSettingsApi } from '@ecad/core/contracts';

/**
 * Name für „erstellt, geprüft, freigegeben von“: Vorschlag aus den App-Einstellungen, ein geänderter Name
 * wird dort gemerkt (Selbstauskunft, ADR 0062).
 */
export function useUserName(api: {
  readonly settings: Pick<EcadSettingsApi, 'get'>;
  readonly quality: Pick<EcadQualityApi, 'setUserName'>;
}): { readonly userName: string; readonly remember: (name: string) => void } {
  const [userName, setUserName] = useState('');
  const { settings } = api;
  useEffect(() => {
    let active = true;
    void settings.get().then((result) => {
      if (active && result.ok) setUserName(result.value.userName);
    });
    return () => {
      active = false;
    };
  }, [settings]);
  return {
    userName,
    remember: (name) => {
      if (name === userName) return;
      setUserName(name);
      // Ein Fehlschlag stört nicht: Der Name steht schon im Projekt.
      void api.quality.setUserName({ userName: name });
    },
  };
}
