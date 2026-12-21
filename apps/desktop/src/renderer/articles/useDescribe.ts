import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { EcadError } from '@ecad/core/contracts';
import { describeError } from '../errors';

/** Meldungstext zu einem Fehler (Regel-/Befehlsgründe `commandErrors.<reason>`, sonst Fehlercode). */
export function useDescribe(): (error: EcadError) => string {
  const { t, i18n } = useTranslation();
  return useCallback(
    (error: EcadError) =>
      describeError(
        (key, params) => (params === undefined ? t(key) : t(key, params)),
        (key) => i18n.exists(key),
        error,
      ),
    [t, i18n],
  );
}
