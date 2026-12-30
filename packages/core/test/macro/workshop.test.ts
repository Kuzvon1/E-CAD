/** M15 T4: Werkstatt, Angaben ändern und Makros mit Bildern (ADR 0098). */
import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  MacroFormat,
  canonicalJson,
  closeMacroWorkshop,
  createDocumentEditor,
  createDocumentState,
  createMacro,
  createObjects,
  deleteObjects,
  moveObjects,
  openMacroWorkshop,
  updateMacroDetails,
  updateObjects,
  validateMacroFile,
  type DocumentEditor,
  type DocumentState,
  type ImageAsset,
  type Macro,
  type MacroPlaceholder,
} from '../../src/index';
import {
  buildEveryKindDocument,
  buildGoldenPlcDocument,
  buildGoldenTerminalCableDocument,
  buildGoldenWiringDocument,
  buildRandomProject,
  createRng,
  createSequentialIdGenerator,
  samplePng,
} from '../../src/test-support/index';
import { def, must } from '../helpers';
import fixtureV1 from '../fixtures/m11/macros/motorabgang.ecadmacro.json?raw';
import fixtureV2 from '../fixtures/m15/macro-v2.ecadmacro.json?raw';
import { buildFeeder, MacroId } from './motorFeeder';

const read = (text: string): Macro =>
  must(validateMacroFile(JSON.parse(text), { unknownFields: 'reject' })).file.macro;

const meta = {
  id: MacroId,
  name: 'Zufall',
  description: '',
  category: '',
  keywords: [],
  placeholders: ['leistung', 'funktion'].map((key) => ({
    key,
    kind: 'text' as const,
    label: key,
    defaultValue: '',
    bindings: [],
  })),
  valueSets: [],
};

function open(macro: Macro): {
  workshop: Extract<ReturnType<typeof openMacroWorkshop>, { ok: true }>['value'];
  editor: DocumentEditor;
} {
  const workshop = must(openMacroWorkshop(macro));
  const editor = createDocumentEditor(must(createDocumentState(workshop.snapshot)), {
    generateId: createSequentialIdGenerator('workshop'),
    now: () => 0,
  });
  return { workshop, editor };
}

function expectUnchanged(macro: Macro, label: string): void {
  const { workshop, editor } = open(macro);
  const result = must(closeMacroWorkshop(workshop, editor.getState()));
  expect(canonicalJson(result.macro), label).toBe(canonicalJson(macro));
  expect(result.removedBindings, label).toEqual([]);
  expect(result.updatedDefaults, label).toEqual([]);
}

/** Ergänzt Bilder, Platzhalter aller Arten, Wertesätze und einen nur dort benutzten Artikel. */
function enrich(macro: Macro, seed: number): Macro {
  const rng = createRng(seed);
  const { content } = macro;
  const wires = content.objects.filter((o) => o.kind === 'wire');
  const placeholders: MacroPlaceholder[] = macro.placeholders.map((p) =>
    p.key === 'leistung' ? { ...p, defaultValue: '2,2' } : p,
  );
  if (wires.length > 0) {
    placeholders.push({
      key: 'querschnitt',
      kind: 'crossSection',
      label: 'Querschnitt',
      defaultValue: '2500',
      bindings: wires
        .filter(() => rng.bool(0.7))
        .map((w) => ({ field: 'wire.crossSection', objectId: w.id })),
    });
  }
  const assignment = content.articleAssignments?.[0];
  const articles = [...(content.articles ?? [])];
  const first = articles[0];
  if (assignment !== undefined && first !== undefined) {
    const extra = {
      ...first,
      id: '0000cccc-0000-4000-8000-000000000001',
      orderNumber: 'NUR-WERTESATZ',
      accessories: [],
    };
    articles.push(extra);
    placeholders.push({
      key: 'artikel',
      kind: 'article',
      label: 'Artikel',
      defaultValue: assignment.articleId,
      bindings: [{ field: 'articleAssignment.article', assignmentId: assignment.id }],
    });
  }
  const imageObject = {
    id: '0000dddd-0000-4000-8000-000000000001',
    pageId: def(content.objects[0]).pageId,
    layerId: BuiltinIds.layers.graphics,
    z: 1,
    kind: 'image' as const,
    origin: { x: content.anchor.x, y: content.anchor.y },
    width: 2_000,
    height: 1_500,
    quarterTurns: 0 as const,
    mirrored: false,
    image: samplePng(seed, 4, 3).ref,
  };
  const png = samplePng(seed, 4, 3);
  const withImage = rng.bool();
  const next: Macro = {
    ...macro,
    content: {
      ...content,
      objects: withImage ? [...content.objects, imageObject] : content.objects,
      devices: content.devices.map((d, i) =>
        i === 0 ? { ...d, description: 'Motor {{leistung}} kW' } : d,
      ),
      ...(articles.length > 0 ? { articles } : {}),
      ...(withImage
        ? { images: [{ ref: png.ref, data: Buffer.from(png.bytes).toString('base64') }] }
        : {}),
    },
    placeholders,
    valueSets: [
      {
        name: 'A',
        values: {
          leistung: '4',
          ...(placeholders.some((p) => p.key === 'artikel')
            ? { artikel: '0000cccc-0000-4000-8000-000000000001' }
            : {}),
        },
      },
    ],
  };
  must(
    validateMacroFile(
      { format: MacroFormat.id, formatVersion: MacroFormat.version, macro: next },
      { unknownFields: 'reject' },
    ),
  );
  return next;
}

function randomMacros(count: number): Macro[] {
  const sources: DocumentState[] = [
    buildFeeder().editor.getState(),
    ...[
      buildGoldenTerminalCableDocument(),
      buildGoldenPlcDocument(),
      buildGoldenWiringDocument(),
      buildEveryKindDocument(),
      ...Array.from({ length: 6 }, (_, i) => buildRandomProject(i + 1)),
    ]
      .map((s) => must(createDocumentState(s)))
      .filter((s) => s.pageObjects.size > 0),
  ];
  const out: Macro[] = [];
  for (let seed = 1; out.length < count; seed++) {
    const rng = createRng(seed);
    const source = def(sources[seed % sources.length]);
    const pages = [...source.pages.keys()].filter((id) => source.getPageObjectIds(id).length > 0);
    const probability = rng.pick([0.2, 0.5, 0.8, 1]);
    const ids = source.getPageObjectIds(rng.pick(pages)).filter(() => rng.bool(probability));
    const created = createMacro(source, ids, meta);
    if (created.ok) out.push(enrich(created.value.macro, seed));
  }
  return out;
}

describe('Werkstatt öffnen und schließen ohne Änderung', () => {
  it.each([
    ['motorabgang (Version 1)', fixtureV1],
    ['macro-v2 (Stand 0.14.0)', fixtureV2],
  ])('Fixture %s', (name, text) => {
    expectUnchanged(read(text), name);
  });

  it('Zufallsmakros mit Wertesätzen, Kabeln, Artikeln und Bildern', () => {
    const macros = randomMacros(150);
    expect(macros.filter((m) => m.content.images !== undefined).length).toBeGreaterThan(20);
    expect(macros.filter((m) => (m.content.cables?.length ?? 0) > 0).length).toBeGreaterThan(10);
    expect(
      macros.filter((m) => m.placeholders.some((p) => p.kind === 'article')).length,
    ).toBeGreaterThan(10);
    macros.forEach((m, i) => {
      expectUnchanged(m, `Makro ${String(i)}`);
    });
  });

  it('auch nach Ändern und Rückgängig', () => {
    const macro = read(fixtureV2);
    const { workshop, editor } = open(macro);
    const ids = editor.getState().getPageObjectIds(workshop.pageId);
    must(editor.execute(deleteObjects(ids)));
    must(editor.undo());
    expect(canonicalJson(must(closeMacroWorkshop(workshop, editor.getState())).macro)).toBe(
      canonicalJson(macro),
    );
  });
});

describe('Werkstatt mit Änderungen', () => {
  const base = () => read(fixtureV2);
  /** Artikel, den nur ein Wertesatz nennt. */
  const onlyInValueSet = 'ea215a36-0000-4000-8000-000000000058';

  it('gelöschte gebundene Leitung: Hinweis, Makro bleibt gültig', () => {
    const macro = base();
    const bound = def(macro.placeholders.find((p) => p.key === 'querschnitt')).bindings;
    const { workshop, editor } = open(macro);
    must(editor.execute(deleteObjects(bound.map((b) => ('objectId' in b ? b.objectId : '')))));
    const result = must(closeMacroWorkshop(workshop, editor.getState()));
    expect(result.removedBindings).toEqual([{ key: 'querschnitt', count: bound.length }]);
    expect(result.notices).toContainEqual({ code: 'placeholderUnused', key: 'querschnitt' });
    expect(result.macro.id).toBe(macro.id);
    expect(result.macro.valueSets).toEqual(macro.valueSets);
    must(
      validateMacroFile(
        { format: MacroFormat.id, formatVersion: MacroFormat.version, macro: result.macro },
        { unknownFields: 'reject' },
      ),
    );
  });

  it('geänderter Querschnitt aller gebundenen Leitungen wird Vorgabewert', () => {
    const macro = base();
    const bound = def(macro.placeholders.find((p) => p.key === 'querschnitt')).bindings;
    const { workshop, editor } = open(macro);
    for (const b of bound) {
      const id = 'objectId' in b ? b.objectId : '';
      const wire = def(editor.getState().pageObjects.get(id));
      if (wire.kind !== 'wire') throw new Error('keine Leitung');
      must(
        editor.execute(
          updateObjects([
            { id, patch: { attributes: { ...wire.attributes, crossSection: 4000 } } },
          ]),
        ),
      );
    }
    const result = must(closeMacroWorkshop(workshop, editor.getState()));
    expect(result.updatedDefaults).toEqual(['querschnitt']);
    expect(result.macro.placeholders.find((p) => p.key === 'querschnitt')?.defaultValue).toBe(
      '4000',
    );
  });

  it('alles verschoben: Bezugspunkt wandert mit, Lage relativ dazu bleibt', () => {
    const macro = base();
    const { workshop, editor } = open(macro);
    must(
      editor.execute(moveObjects(editor.getState().getPageObjectIds(workshop.pageId), 1_200, 800)),
    );
    const next = must(closeMacroWorkshop(workshop, editor.getState())).macro;
    expect(next.content.anchor).toEqual({
      x: macro.content.anchor.x + 1_200,
      y: macro.content.anchor.y + 800,
    });
    expect(next.content.articles).toEqual(macro.content.articles);
    expect(next.content.cables).toEqual(macro.content.cables);
  });

  it('gelöschte Symbole nehmen Betriebsmittel und Zuordnungen mit; Artikel der Wertesätze bleiben', () => {
    const macro = base();
    const { workshop, editor } = open(macro);
    const symbols = editor
      .getState()
      .getPageObjectIds(workshop.pageId)
      .filter((id) => editor.getState().pageObjects.get(id)?.kind === 'symbol');
    must(editor.execute(deleteObjects(symbols)));
    const next = must(closeMacroWorkshop(workshop, editor.getState())).macro;
    expect(next.content.projectSymbols).toEqual([]);
    expect(next.content.devices.length).toBeLessThan(macro.content.devices.length);
    expect(next.content.articles?.map((a) => a.id)).toContain(onlyInValueSet);
    const devices = new Set(next.content.devices.map((d) => d.id));
    for (const a of next.content.articleAssignments ?? []) {
      if (a.owner.kind === 'device') expect(devices.has(a.owner.id)).toBe(true);
    }
  });

  it('neues Bild braucht Daten; leere Seite und unbekannte Marke werden abgelehnt', () => {
    const macro = read(fixtureV2);
    const { workshop, editor } = open(macro);
    const png = samplePng(9);
    must(
      editor.execute(
        createObjects([
          {
            kind: 'image',
            pageId: workshop.pageId,
            origin: { x: 1_000, y: 1_000 },
            width: 1_000,
            height: 1_000,
            quarterTurns: 0,
            mirrored: false,
            image: png.ref,
          },
        ]),
      ),
    );
    const missing = closeMacroWorkshop(workshop, editor.getState());
    expect(missing.ok ? 'ok' : missing.error.params?.['reason']).toBe('imageMissing');
    const saved = must(closeMacroWorkshop(workshop, editor.getState(), { images: [png] })).macro;
    expect(saved.content.images?.map((i) => i.ref)).toEqual([png.ref]);
    expectUnchanged(saved, 'mit neuem Bild');

    must(
      editor.execute(
        createObjects([
          {
            kind: 'text',
            pageId: workshop.pageId,
            position: { x: 0, y: 0 },
            content: '{{neu}}',
            height: 350,
            rotation: 0,
            hAlign: 'left',
            vAlign: 'baseline',
            font: 'standard',
            color: null,
          },
        ]),
      ),
    );
    const unknown = closeMacroWorkshop(workshop, editor.getState(), { images: [png] });
    expect(unknown.ok ? 'ok' : unknown.error.params?.['reason']).toBe('macroUnknownPlaceholder');

    must(editor.execute(deleteObjects(editor.getState().getPageObjectIds(workshop.pageId))));
    const empty = closeMacroWorkshop(workshop, editor.getState());
    expect(empty.ok ? 'ok' : empty.error.params?.['reason']).toBe('macroEmpty');
  });
});

describe('createMacro mit Bildern', () => {
  const png: ImageAsset = samplePng(5);
  const withImage = () => {
    const feeder = buildFeeder();
    must(
      feeder.editor.execute(
        createObjects([
          {
            kind: 'image',
            pageId: feeder.pageId,
            origin: { x: 1_000, y: 1_000 },
            width: 1_000,
            height: 1_000,
            quarterTurns: 0,
            mirrored: false,
            image: png.ref,
          },
        ]),
      ),
    );
    const state = feeder.editor.getState();
    return { state, ids: state.getPageObjectIds(feeder.pageId) };
  };

  it('legt die übergebenen Daten bei, nur die benutzten', () => {
    const { state, ids } = withImage();
    const { macro } = must(createMacro(state, ids, meta, { images: [samplePng(6), png] }));
    expect(macro.content.images?.map((i) => i.ref)).toEqual([png.ref]);
    expectUnchanged(macro, 'mit Bild');
  });

  it('ohne Daten → imageMissing', () => {
    const { state, ids } = withImage();
    const r = createMacro(state, ids, meta);
    expect(r.ok ? 'ok' : r.error.params?.['reason']).toBe('imageMissing');
  });

  it('ohne Bild fehlt der Schlüssel, auch wenn Daten übergeben werden', () => {
    const feeder = buildFeeder();
    const state = feeder.editor.getState();
    const plain = must(createMacro(state, feeder.objectIds, meta)).macro;
    const given = must(createMacro(state, feeder.objectIds, meta, { images: [png] })).macro;
    expect('images' in plain.content).toBe(false);
    expect(canonicalJson(given)).toBe(canonicalJson(plain));
  });
});

describe('Angaben ändern', () => {
  it('Name, Ordner, Wertesätze; Werte entfernter Platzhalter entfallen', () => {
    const macro = read(fixtureV2);
    const next = must(
      updateMacroDetails(macro, {
        name: 'Neu',
        category: 'A/B',
        placeholders: macro.placeholders.filter((p) => p.key !== 'schutzschalter'),
      }),
    );
    expect(next).toMatchObject({ name: 'Neu', category: 'A/B', id: macro.id });
    expect(next.content).toBe(macro.content);
    expect(next.valueSets[0]?.values).toEqual({ leistung: '0,75 kW', querschnitt: '1500' });
  });

  it('noch benutzter Textplatzhalter und leerer Name werden abgelehnt', () => {
    const macro = read(fixtureV2);
    const used = updateMacroDetails(macro, { placeholders: [], valueSets: [] });
    expect(used.ok ? 'ok' : used.error.params?.['reason']).toBe('macroUnknownPlaceholder');
    expect(updateMacroDetails(macro, { name: '' }).ok).toBe(false);
  });
});
