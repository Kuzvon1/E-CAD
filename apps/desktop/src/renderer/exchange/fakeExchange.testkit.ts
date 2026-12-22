import { createDocumentState, err, ecadError, ok } from '@ecad/core';
import type {
  DocumentSnapshot,
  DocumentState,
  EcadExchangeApi,
  ExportAppendRequest,
  ExportBeginRequest,
  ExportFinishRequest,
  ProjectInfo,
} from '@ecad/core/contracts';
import { createI18n } from '../../shared/i18n';
import type { SheetInput } from './exportSheets';

/** Attrappe und Eingaben für die Tests von Import und Export (M9 T6). */

export interface ExchangeLog {
  readonly begun: ExportBeginRequest[];
  readonly appended: ExportAppendRequest[];
  readonly finished: ExportFinishRequest[];
  readonly cancelled: string[];
  readonly calls: string[];
}

export function fakeExchange(overrides: Partial<EcadExchangeApi> = {}): {
  api: EcadExchangeApi;
  log: ExchangeLog;
} {
  const log: ExchangeLog = {
    begun: [],
    appended: [],
    finished: [],
    cancelled: [],
    calls: [],
  };
  const cancelledByUser = err(ecadError('CANCELLED'));
  const answer = <T>(name: string, value: T): Promise<T> => {
    log.calls.push(name);
    return Promise.resolve(value);
  };
  const api: EcadExchangeApi = {
    exportBegin: (request) => {
      log.begun.push(request);
      return answer('exportBegin', ok({ token: 'token-1' }));
    },
    exportAppend: (request) => {
      log.appended.push(request);
      return answer('exportAppend', ok(null));
    },
    exportFinish: (request) => {
      log.finished.push(request);
      return answer('exportFinish', ok({ fileCount: 1 }));
    },
    exportCancel: (token) => {
      log.cancelled.push(token);
      return answer('exportCancel', ok(null));
    },
    exportXlsx: () => answer('exportXlsx', ok(null)),
    importDxf: () => answer('importDxf', cancelledByUser),
    exportLabels: () => answer('exportLabels', ok(null)),
    importLabels: () => answer('importLabels', cancelledByUser),
    exportProjectJson: () =>
      answer(
        'exportProjectJson',
        ok({ directoryName: 'P.ecadjson', writtenCount: 3, unchangedCount: 2, removedCount: 1 }),
      ),
    importProjectJson: () => answer('importProjectJson', ok(null)),
    ...overrides,
  };
  return { api, log };
}

export function stateOf(snapshot: DocumentSnapshot): DocumentState {
  const result = createDocumentState(snapshot);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

export const projectInfo: ProjectInfo = {
  projectId: 'p',
  name: 'Förderband',
  description: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  modifiedAt: '2026-01-01T00:00:00.000Z',
  createdWithAppVersion: '0',
};

export function sheetInput(state: DocumentState): SheetInput {
  const i18n = createI18n('de');
  return { state, projectInfo, language: 'de', translate: (key) => i18n.t(key) };
}
