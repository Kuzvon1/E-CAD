import { validateArticleFunctions } from '../articles/validateFunctions';
import type { PreviewApplyFunctions } from '../contracts/deviceFunctions';
import { canonicalEquals } from '../model/canonical';

/** Vorlage auf mehrere Artikel (Contract `PreviewApplyFunctions`). Verglichen wird in Normalform. */
export const previewApplyFunctions: PreviewApplyFunctions = (articles, functions) => {
  const checked = validateArticleFunctions(functions);
  const wanted = checked.ok ? checked.value : functions;
  return articles.map((a) => ({
    key: { manufacturer: a.manufacturer, orderNumber: a.orderNumber },
    status:
      a.functions === undefined
        ? 'set'
        : canonicalEquals(a.functions, wanted)
          ? 'equal'
          : 'conflict',
  }));
};
