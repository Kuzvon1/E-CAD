import {
  createDocumentState,
  type DocumentSnapshot,
  type DocumentState,
  type ProjectInfo,
  type TextObject,
  type Translation,
  type TranslationScope,
} from '../../src/index';
import { buildGoldenCabinetDocument, buildGoldenDocument } from '../../src/test-support/index';
import { must } from '../helpers';

/** Beispielschrank mit genau einem gesetzten Text `Q-<Textart>` je Textart. */

const uuid = (n: number): string => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;

export const projectInfo: ProjectInfo = {
  projectId: uuid(1),
  name: 'Q-project',
  description: 'Zeile 1\nZeile 2',
  createdAt: '2026-12-23T00:00:00.000Z',
  modifiedAt: '2026-12-23T00:00:00.000Z',
  createdWithAppVersion: '0.0.0',
};

function textObject(): TextObject {
  const found = buildGoldenDocument().pageObjects.find((o) => o.kind === 'text');
  if (found?.kind !== 'text') throw new Error('golden text missing');
  return found;
}

/** Ersetzt in der ersten passenden Entität das Feld. */
function setFirst<T extends object>(
  list: readonly T[],
  patch: (item: T) => Partial<T> | object,
  matches: (item: T) => boolean = () => true,
): T[] {
  const index = list.findIndex(matches);
  if (index < 0) throw new Error('entity missing');
  return list.map((item, i) => (i === index ? { ...item, ...patch(item) } : item));
}

export function snapshotWithTexts(): DocumentSnapshot {
  const base = buildGoldenCabinetDocument();
  const clear = <T extends { readonly description: string }>(list: readonly T[]): T[] =>
    list.map((e) => ({ ...e, description: '' }));
  const strip = base.stripEntries.find((e) => e.kind === 'terminal');
  if (strip === undefined) throw new Error('terminal missing');
  const pageId = base.pages[0]?.id;
  const layerId = base.layers[0]?.id;
  if (pageId === undefined || layerId === undefined) throw new Error('page missing');
  return {
    ...base,
    properties: [{ key: 'kunde', value: 'Q-projectProperty' }],
    devices: setFirst(clear(base.devices), () => ({ description: 'Q-device' })),
    stripEntries: [
      ...setFirst(
        base.stripEntries.map((e) =>
          e.kind === 'accessory' ? { ...e, label: '' } : { ...e, description: '' },
        ),
        () => ({ description: 'Q-terminal' }),
        (e) => e.kind === 'terminal',
      ),
      {
        id: uuid(2),
        stripId: strip.stripId,
        sortIndex: 9_999,
        kind: 'accessory',
        accessory: 'groupMarker',
        label: 'Q-groupMarker',
      },
    ],
    pages: setFirst(
      base.pages.map((p) => ({ ...p, title: '' })),
      () => ({ title: 'Q-page' }),
    ),
    structureNodes: setFirst(clear(base.structureNodes), () => ({ description: 'Q-structure' })),
    pageObjects: [
      ...base.pageObjects,
      { ...textObject(), id: uuid(3), pageId, layerId, content: 'Q-graphicText' },
    ],
    plcChannels: setFirst(
      base.plcChannels.map((c) => ({ ...c, comment: '' })),
      () => ({ comment: 'Q-plcChannel' }),
    ),
    potentials: setFirst(clear(base.potentials), () => ({ description: 'Q-potential' })),
    articles: setFirst(clear(base.articles), () => ({ description: 'Q-article' })),
    cableTypes: setFirst(clear(base.cableTypes), () => ({ description: 'Q-cableType' })),
    terminalTypes: setFirst(clear(base.terminalTypes), () => ({ description: 'Q-terminalType' })),
    cabinets: setFirst(clear(base.cabinets), () => ({ description: 'Q-cabinet' })),
    reportDefinitions: [
      {
        id: uuid(4),
        reportKind: 'deviceList',
        section: 'back',
        sortIndex: 0,
        title: 'Q-reportTitle',
        templateId: null,
        filter: {},
        pageFormat: null,
        orientation: null,
        frameTemplateId: null,
        designationPrefix: '',
      },
    ],
  };
}

export const stateOf = (snapshot: DocumentSnapshot): DocumentState =>
  must(createDocumentState(snapshot));

let entryId = 100;
export const entry = (
  scope: TranslationScope,
  source: string,
  texts: Record<string, string>,
): Translation => ({ id: uuid(entryId++), scope, source, texts });
