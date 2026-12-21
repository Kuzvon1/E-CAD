import type { EcadError } from '@ecad/core/contracts';

type Translate = (key: string, params?: Record<string, string | number | boolean>) => string;
type Exists = (key: string) => boolean;

/** Für den Anwender verständliche Fassung technischer Gründe (`params.reason`). */
const ReasonKeys: Readonly<Record<string, string>> = {
  layerLocked: 'errorReasons.layerLocked',
  reportWrite: 'errorReasons.reportWrite',
  duplicatePageNumber: 'errorReasons.duplicatePageNumber',
  duplicateCode: 'errorReasons.duplicateCode',
  inUse: 'errorReasons.inUse',
  usedByPages: 'errorReasons.inUse',
  hasChildren: 'errorReasons.inUse',
  builtinDelete: 'errorReasons.builtin',
  builtinModify: 'errorReasons.builtin',
  builtinKeyChange: 'errorReasons.builtin',
  cycle: 'errorReasons.cycle',
  netlist: 'errorReasons.netlist',
  netlistWrite: 'errorReasons.netlistWrite',
};

/**
 * Meldungstext zu einem Fehler: Regelmeldung (`ruleMessageKey`, z. B. `rules.structure.lowercase`),
 * dann lesbarer Grund, sonst die allgemeine Meldung zum Fehlercode.
 */
export function describeError(t: Translate, exists: Exists, error: EcadError): string {
  const rule = error.params?.['ruleMessageKey'];
  if (typeof rule === 'string' && exists(rule)) return t(rule);
  const reason = error.params?.['reason'];
  if (typeof reason === 'string') {
    const key = ReasonKeys[reason];
    if (key !== undefined && exists(key)) return t(key);
    const commandKey = `commandErrors.${reason}`;
    if (exists(commandKey)) {
      const params: Record<string, string | number | boolean> = {};
      for (const [name, value] of Object.entries(error.params ?? {})) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          params[name] = value;
        }
      }
      return t(commandKey, params);
    }
  }
  const key = exists(error.messageKey) ? error.messageKey : 'errors.INTERNAL';
  return t(key, error.params === undefined ? undefined : { ...error.params });
}
