// @vitest-environment jsdom
// M15-Review G5: Fehler beim Wiederaufnehmen erscheinen sofort; ein fehlendes Bild verdeckt die übrigen nicht.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { createDocumentState, ecadError, err, ok } from '@ecad/core';
import type { ImageAsset, ProjectState, TitleBlockDefinition } from '@ecad/core/contracts';
import { buildGoldenDocument, samplePng } from '@ecad/core/test-support';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { requestOutput, type OutputHostProps } from '../output/outputHost';
import { storeDraft } from './draftStore';
import { TemplateEditorHost } from './TemplateEditorHost';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const present = samplePng(1, 40, 20);
const missing = samplePng(2, 40, 20);

const state = (() => {
  const result = createDocumentState(buildGoldenDocument());
  if (!result.ok) throw new Error('state');
  return result.value;
})();
const adapter = { state, settledState: state, subscribe: () => () => undefined };

vi.mock('../document/DocumentAdapter', () => ({ activeDocumentAdapter: () => adapter }));
vi.mock('./draftImages', () => ({
  getDraftImages: () => Promise.resolve([present]),
  putDraftImages: () => Promise.resolve(),
  removeDraftImages: () => Promise.resolve(),
}));

const template = [...state.titleBlockTemplates.values()][0];
if (template === undefined) throw new Error('template');
const graphic = (asset: ImageAsset, x: number) => ({
  kind: 'image' as const,
  origin: { x, y: 0 },
  width: 400,
  height: 200,
  quarterTurns: 0 as const,
  mirrored: false,
  image: asset.ref,
});
const draft = {
  ...template.definition,
  titleBlock: {
    ...template.definition.titleBlock,
    graphics: [
      ...(template.definition.titleBlock?.graphics ?? []),
      graphic(present, 0),
      graphic(missing, 500),
    ],
  },
} as TitleBlockDefinition;

const projectState = {
  status: 'open',
  info: { projectId: 'p', name: 'P', description: '' },
} as unknown as ProjectState;

const api = {
  project: {
    onStateChanged: () => () => undefined,
    getState: () => Promise.resolve(ok(projectState)),
  },
  images: {
    // Wie Main: fehlt eines, kommt keines.
    getImages: ({ hashes }: { hashes: readonly string[] }) =>
      Promise.resolve(
        hashes.includes(missing.ref.hash)
          ? err(ecadError('VALIDATION_FAILED', { reason: 'imageMissing' }))
          : ok([present]),
      ),
    adoptImages: () =>
      Promise.resolve(err(ecadError('VALIDATION_FAILED', { reason: 'imageLimitReached' }))),
  },
} as unknown as OutputHostProps['api'];

let root: Root | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  window.localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('Schriftfeld-Editor: Bilder beim Wiederaufnehmen', () => {
  it('meldet den Fehler sofort und zeigt die vorhandenen Bilder', async () => {
    storeDraft('p', {
      templateId: template.id,
      copy: template.builtinKey !== null,
      name: 'Entwurf',
      baseName: 'Entwurf',
      base: template.definition,
      draft,
    });
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    const i18n = createI18n('de');
    act(() => {
      root?.render(
        <I18nextProvider i18n={i18n}>
          <TemplateEditorHost api={api} controller={null} />
        </I18nextProvider>,
      );
    });
    await settle();
    act(() => {
      requestOutput({ type: 'editTemplate', templateId: template.id });
    });
    await settle();
    const submit = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === i18n.t('templateEditor.restore'),
    );
    act(() => submit?.click());
    await settle();
    expect(document.querySelector('[data-testid="te-notice"]')?.textContent).toContain('Grenze');
    expect(document.querySelectorAll('[data-testid="te-canvas"] image')).toHaveLength(1);
  });
});
