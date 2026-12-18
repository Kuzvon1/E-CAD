import type { Migration } from '@ecad/core';

/**
 * Migration 2 `document_model` (ADR 0010). NIE ändern: sie ist durch die Golden-Fixtures
 * `schema-v1.ecad` (Migration) und `schema-v2.ecad` (Endzustand) abgesichert.
 *
 * Alle Seed-Werte (Einstellungen, Layer, Standard-Schriftfeldvorlage, feste IDs) stehen hier als
 * eingefrorene Literale und werden bewusst NICHT aus @ecad/core importiert: spätere Änderungen an den
 * Standardwerten in core dürfen diese Migration nicht verändern.
 * v1-Dateien bekommen keine Seite.
 */

const SETTINGS_V2 = {
  designationStyle: 'repeatPrefix',
  defaultPageFormat: 'A3',
  defaultPageOrientation: 'landscape',
  defaultTemplateId: '00000000-0000-4000-8000-000000000201',
  gridSize: 400,
  defaultTextHeight: 350,
};

interface SeedLayer {
  readonly id: string;
  readonly builtinKey: string;
  readonly color: string;
  readonly lineWidth: number;
  readonly sortOrder: number;
}

const LAYERS_V2: readonly SeedLayer[] = [
  {
    id: '00000000-0000-4000-8000-000000000101',
    builtinKey: 'graphics',
    color: '#000000',
    lineWidth: 25,
    sortOrder: 0,
  },
  {
    id: '00000000-0000-4000-8000-000000000102',
    builtinKey: 'text',
    color: '#000000',
    lineWidth: 25,
    sortOrder: 1,
  },
  {
    id: '00000000-0000-4000-8000-000000000103',
    builtinKey: 'dimensions',
    color: '#1f4e79',
    lineWidth: 18,
    sortOrder: 2,
  },
  {
    id: '00000000-0000-4000-8000-000000000104',
    builtinKey: 'frame',
    color: '#000000',
    lineWidth: 50,
    sortOrder: 3,
  },
];

const DEFAULT_TEMPLATE_ID_V2 = '00000000-0000-4000-8000-000000000201';

const DEFAULT_TEMPLATE_DEFINITION_V2 = {
  format: 'ecad-studio.title-block',
  formatVersion: 1,
  frame: {
    margins: {
      left: 2000,
      top: 500,
      right: 500,
      bottom: 500,
    },
    lineWidth: 70,
    zones: {
      targetSize: 5000,
      stripWidth: 500,
      textHeight: 250,
    },
  },
  titleBlock: {
    width: 18000,
    height: 5600,
    graphics: [
      {
        kind: 'rectangle',
        origin: {
          x: 0,
          y: 0,
        },
        width: 18000,
        height: 5600,
        lineWidth: 50,
        fill: null,
      },
      {
        kind: 'line',
        start: {
          x: 0,
          y: 1400,
        },
        end: {
          x: 18000,
          y: 1400,
        },
        width: 25,
        lineType: 'solid',
      },
      {
        kind: 'line',
        start: {
          x: 0,
          y: 2800,
        },
        end: {
          x: 18000,
          y: 2800,
        },
        width: 25,
        lineType: 'solid',
      },
      {
        kind: 'line',
        start: {
          x: 0,
          y: 4200,
        },
        end: {
          x: 18000,
          y: 4200,
        },
        width: 25,
        lineType: 'solid',
      },
      {
        kind: 'line',
        start: {
          x: 9000,
          y: 0,
        },
        end: {
          x: 9000,
          y: 5600,
        },
        width: 25,
        lineType: 'solid',
      },
      {
        kind: 'text',
        position: {
          x: 150,
          y: 120,
        },
        content: 'Kunde',
        labelKey: 'titleBlock.labels.customer',
        height: 180,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'top',
        font: 'standard',
      },
      {
        kind: 'text',
        position: {
          x: 9150,
          y: 120,
        },
        content: 'Seitenbeschreibung',
        labelKey: 'titleBlock.labels.title',
        height: 180,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'top',
        font: 'standard',
      },
      {
        kind: 'text',
        position: {
          x: 150,
          y: 1520,
        },
        content: 'Projekt',
        labelKey: 'titleBlock.labels.project',
        height: 180,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'top',
        font: 'standard',
      },
      {
        kind: 'text',
        position: {
          x: 9150,
          y: 1520,
        },
        content: 'Kennzeichnung',
        labelKey: 'titleBlock.labels.designation',
        height: 180,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'top',
        font: 'standard',
      },
      {
        kind: 'text',
        position: {
          x: 150,
          y: 2920,
        },
        content: 'Projektnummer',
        labelKey: 'titleBlock.labels.projectNumber',
        height: 180,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'top',
        font: 'standard',
      },
      {
        kind: 'text',
        position: {
          x: 9150,
          y: 2920,
        },
        content: 'Bearbeiter',
        labelKey: 'titleBlock.labels.drawnBy',
        height: 180,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'top',
        font: 'standard',
      },
      {
        kind: 'text',
        position: {
          x: 150,
          y: 4320,
        },
        content: 'Firma',
        labelKey: 'titleBlock.labels.company',
        height: 180,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'top',
        font: 'standard',
      },
      {
        kind: 'text',
        position: {
          x: 9150,
          y: 4320,
        },
        content: 'Datum',
        labelKey: 'titleBlock.labels.date',
        height: 180,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'top',
        font: 'standard',
      },
      {
        kind: 'text',
        position: {
          x: 17000,
          y: 5450,
        },
        content: '/',
        labelKey: null,
        height: 350,
        rotation: 0,
        hAlign: 'center',
        vAlign: 'baseline',
        font: 'standard',
      },
    ],
    fields: [
      {
        key: 'customer',
        source: 'project.property.customer',
        position: {
          x: 150,
          y: 1250,
        },
        height: 350,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 8700,
      },
      {
        key: 'title',
        source: 'page.title',
        position: {
          x: 9150,
          y: 1250,
        },
        height: 350,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 8700,
      },
      {
        key: 'project',
        source: 'project.name',
        position: {
          x: 150,
          y: 2650,
        },
        height: 350,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 8700,
      },
      {
        key: 'designation',
        source: 'page.designation',
        position: {
          x: 9150,
          y: 2650,
        },
        height: 350,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 8700,
      },
      {
        key: 'projectNumber',
        source: 'project.property.projectNumber',
        position: {
          x: 150,
          y: 4050,
        },
        height: 350,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 8700,
      },
      {
        key: 'drawnBy',
        source: 'page.field.drawnBy',
        position: {
          x: 9150,
          y: 4050,
        },
        height: 350,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 8700,
      },
      {
        key: 'company',
        source: 'project.property.company',
        position: {
          x: 150,
          y: 5450,
        },
        height: 350,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 8700,
      },
      {
        key: 'date',
        source: 'page.field.date',
        position: {
          x: 9150,
          y: 5450,
        },
        height: 350,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 8700,
      },
      {
        key: 'sheetIndex',
        source: 'page.index',
        position: {
          x: 16300,
          y: 5450,
        },
        height: 350,
        hAlign: 'right',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 800,
      },
      {
        key: 'sheetCount',
        source: 'page.count',
        position: {
          x: 17850,
          y: 5450,
        },
        height: 350,
        hAlign: 'right',
        vAlign: 'baseline',
        font: 'standard',
        maxWidth: 800,
      },
    ],
  },
};

export const documentModel: Migration = {
  version: 2,
  name: 'document_model',
  up(ctx) {
    ctx.exec(`
      CREATE TABLE project_settings (
        id    INTEGER PRIMARY KEY CHECK (id = 1),
        data  TEXT NOT NULL CHECK (json_valid(data))
      ) STRICT;

      CREATE TABLE project_property (
        key    TEXT PRIMARY KEY,
        value  TEXT NOT NULL
      ) STRICT;

      CREATE TABLE structure_node (
        id           TEXT PRIMARY KEY,
        aspect       TEXT NOT NULL CHECK (aspect IN ('function', 'location')),
        parent_id    TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED,
        code         TEXT NOT NULL,
        description  TEXT NOT NULL DEFAULT '',
        sort_order   INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE layer (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        builtin_key  TEXT UNIQUE,
        color        TEXT NOT NULL,
        line_width   INTEGER NOT NULL,
        line_type    TEXT NOT NULL,
        visible      INTEGER NOT NULL,
        locked       INTEGER NOT NULL,
        printable    INTEGER NOT NULL,
        sort_order   INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE title_block_template (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        builtin_key  TEXT,
        definition   TEXT NOT NULL CHECK (json_valid(definition))
      ) STRICT;

      CREATE TABLE page (
        id                TEXT PRIMARY KEY,
        kind              TEXT NOT NULL,
        function_node_id  TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED,
        location_node_id  TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED,
        number            INTEGER NOT NULL,
        title             TEXT NOT NULL DEFAULT '',
        format            TEXT NOT NULL,
        orientation       TEXT NOT NULL,
        template_id       TEXT REFERENCES title_block_template (id) DEFERRABLE INITIALLY DEFERRED,
        grid_size         INTEGER,
        field_values      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(field_values))
      ) STRICT;

      CREATE TABLE page_object (
        id        TEXT PRIMARY KEY,
        page_id   TEXT NOT NULL REFERENCES page (id) DEFERRABLE INITIALLY DEFERRED,
        layer_id  TEXT NOT NULL REFERENCES layer (id) DEFERRABLE INITIALLY DEFERRED,
        kind      TEXT NOT NULL,
        z         INTEGER NOT NULL,
        data      TEXT NOT NULL CHECK (json_valid(data))
      ) STRICT;

      CREATE INDEX page_object_by_page ON page_object (page_id, layer_id, z);
      CREATE INDEX page_by_structure ON page (function_node_id, location_node_id, number);
    `);

    ctx.run('INSERT INTO project_settings (id, data) VALUES (1, ?)', [JSON.stringify(SETTINGS_V2)]);
    for (const layer of LAYERS_V2) {
      ctx.run(
        'INSERT INTO layer (id, name, builtin_key, color, line_width, line_type, visible, locked, printable, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          layer.id,
          '',
          layer.builtinKey,
          layer.color,
          layer.lineWidth,
          'solid',
          1,
          0,
          1,
          layer.sortOrder,
        ],
      );
    }
    ctx.run(
      'INSERT INTO title_block_template (id, name, builtin_key, definition) VALUES (?, ?, ?, ?)',
      [
        DEFAULT_TEMPLATE_ID_V2,
        'Standard',
        'default',
        JSON.stringify(DEFAULT_TEMPLATE_DEFINITION_V2),
      ],
    );
  },
};
