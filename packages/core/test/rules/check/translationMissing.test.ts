import { describe, expect, it } from 'vitest';
import type { DocumentState, Translation, TranslationScope } from '../../../src/index';
import { createDocumentState, toDocumentSnapshot } from '../../../src/index';
import { createSequentialIdGenerator } from '../../../src/test-support/index';
import { messagesOf, Scenario } from './helpers';

/** M10 (T2-1): `page.translationMissing`, Ziel und Schwere wie Fehlerfall F30. */

const nextId = createSequentialIdGenerator('translation-rule');

const entry = (
  source: string,
  texts: Record<string, string>,
  scope: TranslationScope = 'all',
): Translation => ({ id: nextId(), scope, source, texts });

function build(
  targets: readonly string[],
  translations: readonly Translation[],
  titles: readonly string[] = ['Antrieb'],
  functionText = '',
): DocumentState {
  const s = new Scenario('translation-missing');
  titles.forEach((title, i) => {
    const page = s.page(i + 1);
    s.pages[i] = { ...page, title };
  });
  if (functionText !== '') {
    const d = s.device('K1');
    s.devices[0] = { ...d, description: functionText };
  }
  const base = toDocumentSnapshot(s.state(), 'rules', 0);
  const r = createDocumentState({
    ...base,
    settings: { ...base.settings, languages: { source: 'de', targets } },
    translations: [...translations].sort((a, b) => (a.id < b.id ? -1 : 1)),
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const found = (state: DocumentState) => messagesOf(state, 'page.translationMissing');
/** Ohne die mitgelieferten Schriftfeldtexte, die bei Sprachen außer de und en dazukommen. */
const ownTexts = (state: DocumentState) =>
  found(state).filter((x) => ['Antrieb', 'Steuerung'].includes(String(x.params['description'])));

describe('page.translationMissing', () => {
  it('positiv: ein Seitentitel ohne Eintrag', () => {
    const m = found(build(['en'], []));
    expect(m).toHaveLength(1);
    expect(m[0]?.severity).toBe('info');
    expect(m[0]?.params).toEqual({ code: 'en', description: 'Antrieb' });
    expect(m[0]?.targets[0]?.type).toBe('page');
  });

  it('negativ: ohne Zielsprache oder vollständig übersetzt', () => {
    expect(found(build([], []))).toEqual([]);
    expect(found(build(['en'], [entry('Antrieb', { en: 'Drive' })]))).toEqual([]);
    expect(found(build(['en'], [entry('Antrieb', { en: 'Drive' }, 'page')]))).toEqual([]);
  });

  it('Grenzfall: Eintrag einer anderen Textart, fehlende Sprache mit Rückfall auf `all`', () => {
    expect(found(build(['en'], [entry('Antrieb', { en: 'Drive' }, 'device')]))).toHaveLength(1);
    const m = ownTexts(
      build(
        ['en', 'fr'],
        [entry('Antrieb', { en: 'Drive' }, 'page'), entry('Antrieb', { fr: 'Commande' })],
      ),
    );
    expect(m).toEqual([]);
  });

  it('mitgelieferte Schriftfeldtexte fehlen nur in Sprachen außer de und en', () => {
    const m = found(build(['en', 'fr'], [entry('Antrieb', { en: 'Drive', fr: 'Commande' })]));
    expect(m.length).toBeGreaterThan(0);
    expect(new Set(m.map((x) => x.params['code']))).toEqual(new Set(['fr']));
  });

  it('ein Befund je Quelltext mit allen fehlenden Sprachen und eindeutigem Schlüssel', () => {
    const state = build(['en', 'fr'], [], ['Antrieb', 'Antrieb', 'Steuerung'], 'Antrieb');
    const m = ownTexts(state);
    expect(m.map((x) => [x.params['code'], x.params['description']])).toEqual([
      ['en, fr', 'Antrieb'],
      ['en, fr', 'Steuerung'],
    ]);
    expect(new Set(m.map((x) => x.key)).size).toBe(2);
    expect(m[0]?.targets[0]).toEqual({ type: 'page', pageId: [...state.pages.keys()].sort()[0] });
  });
});
