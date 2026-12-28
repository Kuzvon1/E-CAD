// @vitest-environment jsdom
import type { MacroInsertPlan } from '@ecad/core/contracts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const { PlanList } = await import('./MacroLibraryDialog');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Liste „Das entsteht“ (Review M11 N1, W2)', () => {
  it('stellt die Warnung zur Potenzialart nach oben und nennt eigene Symbole', () => {
    const plan: MacroInsertPlan = {
      devices: [],
      continuations: [],
      potentials: [
        { name: 'N', action: 'existing', typeConflict: { inserted: 'N', existing: 'PE' } },
      ],
      ownSymbols: [
        {
          libraryId: 'ecad.iec60617',
          key: 'contact.no',
          name: { de: 'Schließer', en: 'NO contact' },
          reason: 'differs',
        },
      ],
      articleConflicts: [],
    };
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => {
      root.render(<PlanList plan={plan} language="de" />);
    });
    const warning = host.querySelector('[data-testid="macro-plan-warning"]');
    expect(warning?.textContent).toBe('macros.plan.typeConflict');
    const list = host.querySelector('ul');
    // Die Warnung steht vor der Liste.
    expect(warning?.compareDocumentPosition(list as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(list?.textContent).toContain('macros.plan.ownSymbol.differs');
    act(() => {
      root.unmount();
    });
  });
});
