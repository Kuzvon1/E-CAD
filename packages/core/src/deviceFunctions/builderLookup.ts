import type { ChangeBuilder } from '../commands/builder';
import type { DeviceFunctionLookup } from '../contracts/deviceFunctions';

/** `DeviceFunctionLookup` über dem Entwurf eines Befehls: Zuordnungen aus demselben Schritt zählen mit. */
export function builderFunctionLookup(b: ChangeBuilder): DeviceFunctionLookup {
  return {
    assignmentsOfDevice: (id) => b.assignmentsOfOwner({ kind: 'device', id }),
    article: (id) => b.article(id),
    findArticle: (key) => b.findArticleByKey(key),
    hasOwnModel: (id) =>
      b.stripOfDevice(id) !== undefined ||
      b.cableOfDevice(id) !== undefined ||
      b.moduleOfDevice(id) !== undefined,
    activeVariant: b.state.settings.articles.activeVariant,
  };
}
