/** M15 T4: Vorlagenentwurf, Feldquellen, Wirkung, Passprüfung und `updateTemplate` (ADR 0096). */
import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  PageFormats,
  addTitleBlockTemplate,
  canonicalJson,
  computeCrossReferences,
  computePagePaths,
  createCrossReferenceEngine,
  createDocumentEditor,
  createDocumentState,
  createTemplateDraftEditor,
  checkTemplateFit,
  getTemplateUsage,
  listTemplateSources,
  templateDraftOperations as ops,
  templateEditorFunctions,
  updateSettings,
  updatePage,
  updateTitleBlockTemplate,
  validateTitleBlockDefinition,
  type DocumentEditor,
  type DocumentState,
  type EntityId,
  type TemplateElementRef,
  type TitleBlockDefinition,
  type TitleBlockTemplate,
} from '../../src/index';
import { defaultTitleBlockDefinition } from '../../src/model/defaultTitleBlock';
import {
  buildGoldenCrossReferenceDocument,
  buildGoldenWiringDocument,
  buildRandomProject,
  createRng,
  createSequentialIdGenerator,
  samplePng,
  type Rng,
} from '../../src/test-support/index';
import { computeReportContentArea } from '../../../reports/src/layout';
import { canonicalModel } from '../crossReference/xrefHelpers';
import { canon, def, must } from '../helpers';

const editorOf = (state: DocumentState): DocumentEditor =>
  createDocumentEditor(state, {
    generateId: createSequentialIdGenerator('template'),
    now: () => 0,
  });

const base = defaultTitleBlockDefinition;

function randomChange(rng: Rng, d: TitleBlockDefinition): TitleBlockDefinition {
  const graphic = (): TemplateElementRef => ({
    type: 'graphic',
    index: rng.int(0, d.titleBlock.graphics.length),
  });
  const field = (): TemplateElementRef => ({
    type: 'field',
    key: d.titleBlock.fields[rng.int(0, d.titleBlock.fields.length)]?.key ?? 'keins',
  });
  const ref = (): TemplateElementRef => (rng.bool() ? graphic() : field());
  const n = (): number => rng.int(-3_000, 20_000) + rng.pick([0, 0.4]);
  switch (rng.int(0, 10)) {
    case 0:
      return ops.addGraphic(d, {
        kind: 'rectangle',
        origin: { x: n(), y: n() },
        width: n(),
        height: n(),
        lineWidth: 25,
        fill: null,
      });
    case 1:
      return ops.addField(d, {
        source: 'page.title',
        position: { x: n(), y: n() },
        height: rng.int(0, 600),
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: rng.bool() ? null : n(),
      });
    case 2:
      return ops.moveElements(d, [ref(), ref()], { x: n(), y: n() });
    case 3:
      return ops.resizeElement(d, ref(), {
        minX: n(),
        minY: n(),
        maxX: n(),
        maxY: n(),
      });
    case 4:
      return ops.deleteElements(d, [ref()]);
    case 5:
      return ops.setFrame(d, {
        zones: rng.bool()
          ? null
          : { targetSize: 5_000, stripWidth: 500, textHeight: 250, columnCount: rng.int(0, 120) },
      });
    case 6:
      return ops.setSize(d, n(), n());
    case 7:
      return ops.addGraphic(d, {
        kind: 'image',
        origin: { x: n(), y: n() },
        width: 2_000,
        height: 1_500,
        quarterTurns: 0,
        mirrored: false,
        image: samplePng(1).ref,
      });
    case 8:
      return ops.addGraphic(d, {
        kind: 'line',
        start: { x: n(), y: n() },
        end: { x: n(), y: n() },
        width: 25,
        lineType: 'solid',
      });
    default:
      return ops.updateElement(d, field(), { height: rng.int(0, 900) });
  }
}

describe('Entwurf', () => {
  it('bleibt nach jeder Änderung gültig; Rückgängig führt zum Anfang zurück', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const rng = createRng(seed);
      const editor = createTemplateDraftEditor(base);
      let accepted = 0;
      for (let step = 0; step < 100; step++) {
        const before = editor.getDraft();
        const r = editor.apply('x', (d) => randomChange(rng, d));
        if (!r.ok) expect(editor.getDraft()).toBe(before);
        else if (editor.getDraft() !== before) accepted++;
        expect(validateTitleBlockDefinition(editor.getDraft()).ok, `seed ${String(seed)}`).toBe(
          true,
        );
      }
      expect(accepted).toBeGreaterThan(30);
      const last = editor.getDraft();
      let undone = 0;
      while (editor.undo()) undone++;
      expect(undone).toBe(accepted);
      expect(editor.getDraft()).toBe(base);
      while (editor.redo());
      expect(editor.getDraft()).toBe(last);
    }
  });

  it('Größe ändern: Bild behält das Seitenverhältnis, Texte ihre Höhe', () => {
    let d = ops.addGraphic(base, {
      kind: 'image',
      origin: { x: 0, y: 0 },
      width: 2_000,
      height: 1_000,
      quarterTurns: 0,
      mirrored: false,
      image: samplePng(1).ref,
    });
    const image: TemplateElementRef = { type: 'graphic', index: d.titleBlock.graphics.length - 1 };
    d = ops.resizeElement(d, image, { minX: 100, minY: 200, maxX: 4_100, maxY: 5_000 });
    expect(d.titleBlock.graphics.at(-1)).toMatchObject({
      origin: { x: 100, y: 200 },
      width: 4_000,
      height: 2_000,
    });
    const field = def(d.titleBlock.fields[0]);
    d = ops.resizeElement(
      d,
      { type: 'field', key: field.key },
      { minX: 0, minY: 0, maxX: 3_000, maxY: 500 },
    );
    expect(d.titleBlock.fields[0]).toMatchObject({ height: field.height, maxWidth: 3_000 });
  });

  it('geänderter Beschriftungstext folgt nicht mehr der Sprache; `columnCount` entfällt', () => {
    const index = base.titleBlock.graphics.findIndex((g) => g.kind === 'text' && g.labelKey);
    const changed = ops.updateElement(base, { type: 'graphic', index }, { content: 'Eigen' });
    expect(changed.titleBlock.graphics[index]).toMatchObject({ content: 'Eigen', labelKey: null });
    const zones = def(base.frame.zones ?? undefined);
    const fixed = ops.setFrame(base, { zones: { ...zones, columnCount: 10 } });
    const free = ops.setFrame(fixed, { zones: { ...zones, columnCount: undefined as never } });
    expect('columnCount' in def(free.frame.zones ?? undefined)).toBe(false);
  });
});

/** Golden-Dokument der Querverweise: Seite 7 nutzt die eigene Vorlage „Standard 10 Pfade“. */
function xref(): { state: DocumentState; template: TitleBlockTemplate; pageIds: EntityId[] } {
  const state = must(createDocumentState(buildGoldenCrossReferenceDocument()));
  const template = def([...state.titleBlockTemplates.values()].find((t) => t.builtinKey === null));
  const copy = editorOf(state);
  // Alle Seiten auf die eigene Vorlage mit 8 Pfaden, dann auf 10 ändern.
  must(
    copy.execute(
      updateTitleBlockTemplate(template.id, template.definition, {
        name: template.name,
        definition: base,
      }),
    ),
  );
  for (const p of state.pages.keys())
    must(copy.execute(updatePage(p, { templateId: template.id })));
  const next = copy.getState();
  return {
    state: next,
    template: def(next.titleBlockTemplates.get(template.id)),
    pageIds: [...next.pages.keys()],
  };
}

const paths = (state: DocumentState, pageId: EntityId): string =>
  canonicalJson(
    computePagePaths(state, pageId).columns.map((c) => [c.label, c.start, c.end] as const),
  );

const withColumns = (d: TitleBlockDefinition, columnCount: number): TitleBlockDefinition =>
  ops.setFrame(d, { zones: { ...def(d.frame.zones ?? undefined), columnCount } });

describe('updateTemplate', () => {
  it('10 Pfade: Engine = vollständige Berechnung, Leitungsnummern unverändert, ein Undo', () => {
    const { state, template, pageIds } = xref();
    const wiring = must(createDocumentState(buildGoldenWiringDocument()));
    const wire = def([...wiring.pageObjects.values()].find((o) => o.kind === 'wire'));
    const numbered = must(
      createDocumentState({
        ...buildGoldenCrossReferenceDocument(),
        titleBlockTemplates: [...state.titleBlockTemplates.values()],
        pages: [...state.pages.values()],
        pageObjects: [
          ...state.pageObjects.values(),
          {
            ...(wire as Extract<typeof wire, { kind: 'wire' }>),
            pageId: def(pageIds[0]),
            from: { type: 'free', point: { x: 4_000, y: 4_000 } },
            to: { type: 'free', point: { x: 4_000, y: 8_000 } },
            vertices: [],
            attributes: { crossSection: null, color: null, number: '7', numberSource: 'manual' },
          },
        ],
      }),
    );
    const editor = editorOf(numbered);
    const { numbering } = numbered.settings.wires;
    must(
      editor.execute(
        updateSettings({
          wires: {
            ...numbered.settings.wires,
            numbering: { ...numbering, template: '{column}.{counter}' },
          },
        }),
      ),
    );
    const before = editor.getState();
    const engine = createCrossReferenceEngine(before);
    const next = withColumns(template.definition, 10);
    const usage = getTemplateUsage(before, template.id, next);
    expect(usage).toMatchObject({ projectDefault: false, reports: false, numberedWires: 1 });
    expect([...usage.pageIds].sort()).toEqual([...pageIds].sort());
    expect([...usage.changedPathPageIds].sort()).toEqual([...pageIds].sort());

    const changes = must(
      editor.execute(
        updateTitleBlockTemplate(template.id, template.definition, {
          name: 'Zehn',
          definition: next,
        }),
      ),
    );
    expect(changes.changes.map((c) => c.kind)).toEqual(['titleBlockTemplate']);
    const after = editor.getState();
    const update = engine.update(after, changes);
    expect(update.all).toBe(true);
    const full = canonicalModel(computeCrossReferences(after), after);
    expect(canonicalModel(engine.get(), after)).toEqual(full);
    expect(full).not.toEqual(canonicalModel(computeCrossReferences(before), before));
    expect(computePagePaths(after, def(pageIds[0])).columns).toHaveLength(10);
    expect([...after.pageObjects.values()]).toEqual([...before.pageObjects.values()]);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(canon(before));
  });

  it('lehnt mitgelieferte, unbekannte und inzwischen geänderte Vorlagen ab', () => {
    const { state, template } = xref();
    const reason = (id: EntityId, expected: TitleBlockDefinition): unknown => {
      const r = editorOf(state).execute(
        updateTitleBlockTemplate(id, expected, { name: 'x', definition: base }),
      );
      return r.ok ? 'ok' : r.error.params?.['reason'];
    };
    expect(reason(BuiltinIds.defaultTitleBlockTemplate, base)).toBe('builtinModify');
    expect(reason('00000000-0000-4000-8000-00000000dead', base)).toBe('unknownTemplate');
    expect(reason(template.id, withColumns(base, 12))).toBe('templateChanged');
  });

  it('ohne Änderung kein Undo-Schritt', () => {
    const { state, template } = xref();
    const editor = editorOf(state);
    const same = { name: template.name, definition: template.definition };
    expect(
      must(editor.execute(updateTitleBlockTemplate(template.id, template.definition, same)))
        .changes,
    ).toEqual([]);
    expect(editor.canUndo()).toBe(false);
  });

  it('zu großes Schriftfeld auf A4 hoch wird mit Format abgelehnt', () => {
    const { state, template, pageIds } = xref();
    const editor = editorOf(state);
    must(editor.execute(updatePage(def(pageIds[0]), { format: 'A4', orientation: 'portrait' })));
    const wide = ops.setSize(template.definition, 25_000, template.definition.titleBlock.height);
    expect(checkTemplateFit(editor.getState(), template.id, wide)).toEqual([
      { format: 'A4', orientation: 'portrait', reason: 'titleBlock' },
    ]);
    const r = editor.execute(
      updateTitleBlockTemplate(template.id, template.definition, { name: 'x', definition: wide }),
    );
    expect(r.ok ? 'ok' : r.error.params).toMatchObject({
      reason: 'templateDoesNotFit',
      format: 'A4',
      orientation: 'portrait',
      fit: 'titleBlock',
    });
    const high = ops.setSize(template.definition, 18_000, 26_000);
    expect(checkTemplateFit(editor.getState(), template.id, high).map((p) => p.reason)).toContain(
      'reportArea',
    );
    expect(checkTemplateFit(editor.getState(), template.id, template.definition)).toEqual([]);
  });

  it('Passprüfung: wo sie durchlässt, haben die Berichtsseiten Platz', () => {
    const state = must(createDocumentState(buildGoldenCrossReferenceDocument()));
    const rng = createRng(7);
    const formats = ['A4', 'A3', 'A2', 'A1', 'A0'] as const;
    let fitting = 0;
    for (let i = 0; i < 600; i++) {
      const definition = ops.setSize(base, rng.int(1_000, 45_000), rng.int(500, 45_000));
      const format = rng.pick(formats);
      const orientation = rng.pick(['portrait', 'landscape'] as const);
      const one = must(
        createDocumentState({
          ...buildGoldenCrossReferenceDocument(),
          settings: {
            ...state.settings,
            reports: { format: undefined, ...state.settings.reports },
          },
          pages: [],
          pageObjects: [],
        }),
      );
      const only = {
        ...one,
        settings: {
          ...one.settings,
          reports: { ...one.settings.reports, pageFormat: format, orientation },
        },
        pages: new Map(),
        reportDefinitions: new Map(),
      } as DocumentState;
      if (checkTemplateFit(only, 'x', definition).length > 0) continue;
      fitting++;
      const area = computeReportContentArea(format, orientation, definition);
      expect(area.bottom - area.y).toBeGreaterThanOrEqual(2_000);
      const width =
        orientation === 'landscape' ? PageFormats[format].height : PageFormats[format].width;
      expect(definition.titleBlock.width).toBeLessThanOrEqual(width);
    }
    expect(fitting).toBeGreaterThan(100);
  });
});

/** Zufallsprojekt mit eigener Vorlage auf einem Teil der Seiten. */
function assigned(seed: number): { editor: DocumentEditor; templateId: EntityId } | null {
  const state = must(createDocumentState(buildRandomProject(seed)));
  if (state.pages.size === 0) return null;
  const editor = editorOf(state);
  must(editor.execute(addTitleBlockTemplate('Zufall', base)));
  const templateId = def(
    [...editor.getState().titleBlockTemplates.keys()].find(
      (id) => !state.titleBlockTemplates.has(id),
    ),
  );
  const rng = createRng(seed + 1000);
  for (const id of state.pages.keys()) {
    if (rng.bool(0.7)) editor.execute(updatePage(id, { templateId }));
  }
  if (rng.bool(0.3)) editor.execute(updateSettings({ defaultTemplateId: templateId }));
  if (rng.bool(0.3)) {
    const { reports } = editor.getState().settings;
    editor.execute(updateSettings({ reports: { ...reports, templateId } }));
  }
  if (rng.bool(0.6)) {
    const { wires } = editor.getState().settings;
    editor.execute(
      updateSettings({
        wires: { ...wires, numbering: { ...wires.numbering, template: '{column}{counter}' } },
      }),
    );
  }
  return { editor, templateId };
}

describe('getUsage', () => {
  it('ist gleich der wirklichen Änderung (vollständige Neuberechnung vorher und nachher)', () => {
    let applied = 0;
    let withChange = 0;
    let withoutChange = 0;
    let numbered = 0;
    for (let seed = 1; seed <= 120; seed++) {
      const made = assigned(seed);
      if (made === null) continue;
      const { editor, templateId } = made;
      const rng = createRng(seed);
      const before = editor.getState();
      const zones = def(base.frame.zones ?? undefined);
      const next = rng.pick<() => TitleBlockDefinition>([
        () => withColumns(base, rng.int(2, 16)),
        () => ops.setFrame(base, { zones: { ...zones, targetSize: rng.int(2_000, 9_000) } }),
        () => ops.setFrame(base, { zones: null }),
        () => ops.setSize(base, rng.int(5_000, 18_000), rng.int(1_000, 5_000)),
        () =>
          ops.setFrame(base, {
            margins: { ...base.frame.margins, left: rng.int(500, 3_000) },
          }),
      ])();
      const usage = getTemplateUsage(before, templateId, next);
      const r = editor.execute(
        updateTitleBlockTemplate(templateId, base, { name: 'Zufall', definition: next }),
      );
      if (!r.ok) continue;
      applied++;
      const after = editor.getState();
      const users = [...after.pages.values()].filter((p) => p.templateId === templateId);
      expect([...usage.pageIds].sort()).toEqual(users.map((p) => p.id).sort());
      const changed = [...after.pages.keys()].filter(
        (id) => paths(before, id) !== paths(after, id),
      );
      expect([...usage.changedPathPageIds].sort(), `seed ${String(seed)}`).toEqual(changed.sort());
      const wires = [...after.pageObjects.values()].filter(
        (o) => o.kind === 'wire' && o.attributes.number !== '' && changed.includes(o.pageId),
      );
      expect(usage.numberedWires).toBe(
        after.settings.wires.numbering.template.includes('{column}') ? wires.length : 0,
      );
      expect(usage.projectDefault).toBe(after.settings.defaultTemplateId === templateId);
      if (changed.length > 0) withChange++;
      else withoutChange++;
      numbered += usage.numberedWires;
    }
    expect(applied).toBeGreaterThan(60);
    expect(withChange).toBeGreaterThan(20);
    expect(withoutChange).toBeGreaterThan(5);
    expect(numbered).toBeGreaterThan(0);
  });

  it('nennt Berichte über Vorgabe, Berichtseinstellung und Definition', () => {
    const { state, template } = xref();
    const use = (s: DocumentState) => getTemplateUsage(s, template.id, template.definition);
    expect(use(state)).toMatchObject({ reports: false, changedPathPageIds: [] });
    const viaDefault = editorOf(state);
    must(viaDefault.execute(updateSettings({ defaultTemplateId: template.id })));
    expect(use(viaDefault.getState())).toMatchObject({ projectDefault: true, reports: true });
    must(
      viaDefault.execute(
        updateSettings({
          reports: {
            ...state.settings.reports,
            templateId: BuiltinIds.defaultTitleBlockTemplate,
          },
        }),
      ),
    );
    expect(use(viaDefault.getState())).toMatchObject({ projectDefault: true, reports: false });
  });
});

describe('Feldquellen', () => {
  it('nennt alle Quellen mit Gruppe und Beispiel, eigene Schlüssel dazu', () => {
    const { state, pageIds } = xref();
    const list = listTemplateSources(state, def(pageIds[0]), {
      projectInfo: { name: 'Anlage', description: '' },
    });
    const by = new Map(list.map((c) => [c.source, c]));
    expect(by.size).toBe(list.length);
    expect(by.get('project.name')).toEqual({
      source: 'project.name',
      group: 'project',
      example: 'Anlage',
    });
    expect(by.get('page.title')?.example).toBe(state.pages.get(def(pageIds[0]))?.title);
    expect(by.get('page.revision.label')?.group).toBe('revision');
    expect(by.get('project.revision.10.releasedBy')?.group).toBe('revision');
    expect(by.get('structure.location')?.group).toBe('structure');
    expect(list.filter((c) => c.group === 'custom').length).toBeGreaterThan(0);
    expect(templateEditorFunctions.listSources(state, null).length).toBe(list.length);
  });
});
