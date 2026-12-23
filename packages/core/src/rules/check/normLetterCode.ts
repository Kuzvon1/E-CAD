import { FunctionDefinitions } from '../functionDefinitions';
import { type CheckContext, type Finding, devicePageIds } from './context';
import { symbolFunction } from './netFacts';

/**
 * `norm.letterCode` (M10, ab Werk aus): Die Buchstaben des Produktcodes weichen von beiden Vorschlägen der
 * Funktionsdefinition der Hauptdarstellung ab. Quelle: IEC 81346-2. Die Vorschläge sind eine eigene,
 * ungeprüfte Zuordnung (functionDefinitions.ts), darum nur ein Hinweis.
 */
export function checkNormLetterCode(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  const scheme = ctx.state.settings.designation.letterCodeScheme;
  for (const d of ctx.state.devices.values()) {
    const letters = /^[A-Z]+/.exec(d.productCode)?.[0];
    if (letters === undefined) continue;
    for (const id of ctx.state.getDeviceObjectIds(d.id)) {
      const o = ctx.state.pageObjects.get(id);
      if (o?.kind !== 'symbol' || o.role !== 'main') continue;
      const kind = symbolFunction(ctx, o);
      if (kind === undefined || !FunctionDefinitions[kind].isMainFunction) continue;
      const { singleLetter, twoLetter } = FunctionDefinitions[kind].letterCodes;
      if (letters !== singleLetter && letters !== twoLetter) {
        out.push({
          params: {
            device: ctx.deviceDesignation(d),
            code: scheme === 'twoLetter' ? twoLetter : singleLetter,
          },
          targets: [{ type: 'device', deviceId: d.id }],
          pageIds: devicePageIds(ctx, d.id),
        });
      }
      break;
    }
  }
  return out;
}
