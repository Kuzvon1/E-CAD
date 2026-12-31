import { describe, expect, it } from 'vitest';
import de from '../../shared/i18n/locales/de.json';
import en from '../../shared/i18n/locales/en.json';
import { cardPosition, TourSteps } from './tourSteps';

const view = { width: 1280, height: 800 };
const card = { width: 400, height: 220 };

describe('Führung', () => {
  it('hat zu jedem Schritt deutsche und englische Texte und keine übrigen', () => {
    const ids = TourSteps.map((step) => step.id).sort();
    for (const locale of [de, en]) {
      expect(Object.keys(locale.tour.steps).sort()).toEqual(ids);
    }
  });

  it.each([
    ['linke Spalte', { left: 0, top: 70, width: 230, height: 700 }, { left: 244, top: 70 }],
    ['rechte Spalte', { left: 1070, top: 70, width: 210, height: 700 }, { left: 656, top: 70 }],
    ['Werkzeugleiste', { left: 0, top: 0, width: 1280, height: 70 }, { left: 12, top: 84 }],
    ['Statuszeile', { left: 0, top: 775, width: 1280, height: 25 }, { left: 12, top: 541 }],
    [
      'Blatt, kein Platz daneben',
      { left: 230, top: 70, width: 840, height: 700 },
      { left: 450, top: 310 },
    ],
  ])('setzt die Karte neben das Ziel: %s', (_name, target, expected) => {
    expect(cardPosition(target, card, view)).toEqual(expected);
  });

  it('bleibt ohne Ziel mittig bzw. oben und nie außerhalb eines kleinen Fensters', () => {
    expect(cardPosition(null, card, view)).toEqual({ left: 440, top: 290 });
    expect(cardPosition(null, card, view, true)).toEqual({ left: 12, top: 12 });
    const tiny = { width: 380, height: 200 };
    expect(cardPosition({ left: 0, top: 0, width: 380, height: 200 }, card, tiny)).toEqual({
      left: 12,
      top: 12,
    });
  });
});
