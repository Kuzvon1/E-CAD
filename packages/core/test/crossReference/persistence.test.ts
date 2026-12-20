import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot } from '../../src/index';
import {
  canonicalJson,
  computeCrossReferences,
  createDocumentState,
  moveObjects,
  toDocumentSnapshot,
} from '../../src/index';
import { must } from '../helpers';
import { canonicalModel, createHarness, instanceByKey } from './xrefHelpers';

/**
 * Persistenz (T3-6): Querverweise werden nicht gespeichert, sondern aus dem Zustand berechnet. Der
 * db-Roundtrip von `buildGoldenCrossReferenceDocument()` ist in packages/db (document.test.ts, T1) als
 * kanonisch gleich belegt; hier: gleiche kanonische Schnappschüsse (Schreibformat) → gleiches Modell,
 * auch nach Änderungen über Commands.
 */
describe('Querverweise nach Speichern/Laden (T3-6)', () => {
  it('Schnappschuss → kanonisches JSON → Zustand: Modell gleich', () => {
    const h = createHarness();
    must(
      h.editor.execute(
        moveObjects([instanceByKey(h.state(), 'test.xref.contact.no', 5).id], 4_800, 0),
      ),
    );
    const state = h.state();
    const json = canonicalJson(toDocumentSnapshot(state, 'reload', 0));
    const reloaded = must(createDocumentState(JSON.parse(json) as DocumentSnapshot));
    expect(JSON.stringify(canonicalModel(computeCrossReferences(reloaded), reloaded))).toBe(
      JSON.stringify(canonicalModel(h.model(), state)),
    );
  });
});
