import type { Article, ArticleAssignment, DocumentSnapshot } from '../../src/index';
import { buildGoldenCrossReferenceDocument } from '../../src/test-support/index';
import { articleData } from '../articlesHelpers';
import { CO, NC, NO, coil, fn, main } from '../deviceFunctions/support';

/**
 * Golden-Dokument der Querverweise mit Artikeln. K1 hat gezeichnete und freie Kontakte in beiden Blöcken, auch einen
 * freien Wechsler bei ungleich langen Spalten; S1 hat nur freie Kontakte.
 */
export function freeContactsDocument(freeContacts: boolean, withNames = true): DocumentSnapshot {
  const base = buildGoldenCrossReferenceDocument();
  const deviceId = (code: string): string =>
    base.devices.find((d) => d.productCode === code)?.id ?? '';
  const id = (n: number): string => `90000000-0000-4000-8000-00000000000${String(n)}`;
  const contactor: Article = {
    ...articleData('SCH'),
    id: id(1),
    functions: [coil(), main('1/2 3/4 5/6'), ...NO('13/14'), ...NC('21/22'), ...CO('31/32/34')],
  };
  const block: Article = {
    ...articleData('BLOCK'),
    id: id(2),
    functions: [main('7/8'), ...CO('71/72/74'), ...NO('43/44'), ...NC('51/52 61/62')],
  };
  const button: Article = {
    ...articleData('TASTER'),
    id: id(3),
    functions: [fn('pushbuttonNO', '13/14'), fn('lamp', 'X1/X2'), ...NC('21/22')],
  };
  const assignment = (n: number, articleId: string, code: string): ArticleAssignment => ({
    id: id(n),
    articleId,
    owner: { kind: 'device', id: deviceId(code) },
    quantity: 1000,
    quantityMode: 'fixed',
    purpose: 'part',
    variant: '',
    sortIndex: n,
  });
  return {
    ...base,
    settings: {
      ...base.settings,
      crossReferences: {
        ...base.settings.crossReferences,
        contactMirrorFreeContacts: freeContacts,
        contactMirrorConnectionNames: withNames,
      },
    },
    articles: [contactor, block, button],
    articleAssignments: [
      assignment(4, contactor.id, 'K1'),
      assignment(5, block.id, 'K1'),
      assignment(6, button.id, 'S1'),
    ],
  };
}
