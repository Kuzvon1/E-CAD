// @vitest-environment jsdom
/**
 * M12 T7, Abnahme 4: jeder angenommene Wert ist an seiner Wirkungsstelle gekennzeichnet. Die Fußzeilen zu den
 * geschätzten Längen und zum Füllgrad in Verdrahtungsliste und Kanalbelegung prüft `packages/reports`.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConnectivityEngine, createDocumentState } from '@ecad/core';
import { buildGoldenCabinet } from '@ecad/core/test-support';
import type { DocumentState, EcadRendererApiM3 } from '@ecad/core/contracts';
import { createI18n } from '../../shared/i18n';
import { CabinetWindow, type CabinetWindowFocus } from './CabinetWindow';
import { isAssumedIssue } from './assumptions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom hat keine Zeichenfläche.
vi.mock('./CabinetCanvas', () => ({ CabinetCanvas: () => null }));

const { snapshot, ids } = buildGoldenCabinet();
const i18n = createI18n('de');
const api = {
  document: { onMenuCommand: () => () => undefined },
} as unknown as EcadRendererApiM3;

/** Angenommene Werte so verschärft, dass sie Befunde auslösen. */
function state(): DocumentState {
  const built = createDocumentState({
    ...snapshot,
    settings: {
      ...snapshot.settings,
      cabinet: {
        ...snapshot.settings.cabinet,
        ductMaxFillPercent: 1,
        defaultClearance: { top: 30_000, right: 30_000, bottom: 30_000, left: 30_000 },
      },
    },
    articles: snapshot.articles.map((a) => ({
      ...a,
      dimensions: { width: null, height: null, depth: null },
    })),
  });
  if (!built.ok) throw new Error(built.error.code);
  return built.value;
}

let host: HTMLElement | undefined;
afterEach(() => {
  host?.remove();
});

function render(focus: CabinetWindowFocus): HTMLElement {
  const current = state();
  host = document.createElement('div');
  document.body.append(host);
  const element = host;
  act(() => {
    createRoot(element).render(
      <I18nextProvider i18n={i18n}>
        <CabinetWindow
          state={current}
          connectivity={createConnectivityEngine(current).get()}
          api={api}
          initialFocus={focus}
          execute={() => ({ ok: true, value: { changes: [] } })}
          runSteps={() => null}
          describe={() => ''}
          undo={() => undefined}
          redo={() => undefined}
          onClose={() => undefined}
        />
      </I18nextProvider>,
    );
  });
  return element;
}

const marked = (element: Element | null): boolean =>
  element?.querySelector('[data-testid=assumption-mark]') !== null && element !== null;

describe('Zeichen „Annahme“', () => {
  const surfaceId = ids.surfaces.plate ?? '';

  it.each(['clearance', 'ductOverfilled', 'sizeMissing'])('steht am Befund %s', (code) => {
    const findings = [...render({ surfaceId }).querySelectorAll(`[data-code=${code}]`)];
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.filter((f) => !marked(f))).toEqual([]);
  });

  it('fehlt an Befunden ohne angenommenen Wert', () => {
    const others = [...render({ surfaceId }).querySelectorAll('[data-testid=cabinet-finding]')]
      .filter((f) => !isAssumedIssue(f.getAttribute('data-code') ?? ''))
      .filter(marked);
    expect(others).toEqual([]);
  });

  it('steht am Füllgrad, mit Verweis auf Einstellung und Kapitel', () => {
    const element = render({ surfaceId });
    expect(marked(element.querySelector('[data-testid=cabinet-fill] thead'))).toBe(true);
    const note = element.querySelector('[data-testid=assumption-note]');
    expect(note?.textContent).toContain('Projekteigenschaften');
    expect(note?.textContent).toContain('Grenzen und Annahmen');
  });

  it('steht am Mindestabstand und am Ersatzmaß eines Bauteils', () => {
    const element = render({
      surfaceId,
      part: { type: 'placement', id: ids.placements['A1'] ?? '' },
    });
    expect(marked(element.querySelector('fieldset legend'))).toBe(true);
    expect(marked(element.querySelector('.cabinet-warning'))).toBe(true);
  });

  it('gilt auch für die Codes des Meldungsfensters', () => {
    expect(
      ['cabinet.clearance', 'cabinet.ductOverfilled', 'cabinet.sizeMissing'].every(isAssumedIssue),
    ).toBe(true);
    expect(isAssumedIssue('cabinet.overlap')).toBe(false);
  });
});
