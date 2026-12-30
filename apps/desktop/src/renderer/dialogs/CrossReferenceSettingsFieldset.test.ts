// @vitest-environment jsdom
import { DefaultCrossReferenceSettings, type ContactMirrorMode } from '@ecad/core/contracts';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { CrossReferenceSettingsFieldset } from './CrossReferenceSettingsFieldset';
import { draftOf, type CrossReferenceSettingsDraft } from './crossReferenceSettingsLogic';

function render(contactMirror: ContactMirrorMode, freeContacts: boolean) {
  const onChange = vi.fn<(next: CrossReferenceSettingsDraft) => void>();
  const host = document.createElement('div');
  document.body.append(host);
  const value = draftOf({
    ...DefaultCrossReferenceSettings,
    contactMirror,
    contactMirrorFreeContacts: freeContacts,
  });
  flushSync(() => {
    createRoot(host).render(createElement(CrossReferenceSettingsFieldset, { value, onChange }));
  });
  const box = host.querySelector<HTMLInputElement>(
    '[data-testid="project-xref-contactMirrorFreeContacts"]',
  );
  if (box === null) throw new Error('Häkchen fehlt');
  return { box, onChange };
}

describe('Häkchen „Freie Kontakte“ (M14 T6)', () => {
  it('schaltet genau diese Einstellung', () => {
    const { box, onChange } = render('table', false);
    expect(box.checked).toBe(false);
    box.click();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      draftOf({ ...DefaultCrossReferenceSettings, contactMirrorFreeContacts: true }),
    );
  });

  it('nur in der Tabelle bedienbar, der Wert bleibt sichtbar', () => {
    for (const mode of ['list', 'off'] as const) {
      const { box, onChange } = render(mode, true);
      expect(box.disabled).toBe(true);
      expect(box.checked).toBe(true);
      box.click();
      expect(onChange).not.toHaveBeenCalled();
    }
  });
});
