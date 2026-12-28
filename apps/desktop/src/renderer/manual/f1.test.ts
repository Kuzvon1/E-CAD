// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualTopicPattern } from '@ecad/core/contracts';
import { locate } from './book';
import { ManualBook } from './content';
import { installManualKey, manualTopic, ManualTopics } from './f1';

const press = (init: KeyboardEventInit): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { cancelable: true, bubbles: true, ...init });
  document.body.dispatchEvent(event);
  return event;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('F1 je Fenster', () => {
  it('zeigt nur auf vorhandene Kapitel und Anker', () => {
    for (const [window, topic] of Object.entries(ManualTopics)) {
      const [id = '', anchor = ''] = topic.split('#');
      const { chapter } = locate(ManualBook, 'de', `#${topic}`);
      expect(chapter.id, window).toBe(id);
      if (anchor !== '') {
        expect(
          chapter.blocks.some((b) => b.type === 'heading' && b.id === anchor),
          `${window}: ${anchor}`,
        ).toBe(true);
      }
    }
  });

  it('nimmt den obersten Dialog, sonst den Bereich mit dem Fokus, sonst das Inhaltsverzeichnis', () => {
    expect(manualTopic(document)).toBeNull();
    document.body.innerHTML = '<div data-testid="search-panel"><input></div>';
    document.querySelector('input')?.focus();
    expect(manualTopic(document)).toBe('03-zeichnen#suchen-und-ersetzen');
    document.body.innerHTML +=
      '<form role="dialog" data-testid="cabinet-window"></form>' +
      '<form role="dialog" data-testid="cabinet-new-dialog"></form>';
    expect(manualTopic(document)).toBe('11-schaltschrank#schrank-anlegen');
  });

  it('liefert nur Themen, die Main annimmt', () => {
    const pattern = new RegExp(ManualTopicPattern);
    for (const id of Object.keys(ManualTopics)) {
      document.body.innerHTML = `<form role="dialog" data-testid="${id}"></form>`;
      expect(manualTopic(document), id).toMatch(pattern);
    }
  });

  it('fängt nur F1 ohne Zusatztaste ab', () => {
    const open = vi.fn();
    const off = installManualKey(open);
    expect(press({ key: 'F1' }).defaultPrevented).toBe(true);
    expect(press({ key: 'F1', ctrlKey: true }).defaultPrevented).toBe(false);
    off();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
