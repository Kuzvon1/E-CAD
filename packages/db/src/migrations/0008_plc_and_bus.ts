import type { Migration } from '@ecad/core';

/**
 * Migration 8 `plc_and_bus` (ADR 0044). NIE ändern: sie ist durch die Golden-Fixtures `schema-v7.ecad`
 * (Migration) und `schema-v8.ecad` (Endzustand) abgesichert.
 *
 * Additiv: Tabellen für SPS-Stationen, Baugruppen, Kanäle, Netzwerke und Teilnehmer; Projekteinstellung
 * `plc`. Bestehende Zeilen bleiben unverändert, keine neuen Layer. Die Kanalzuordnung steht in
 * `page_object.data`. Der Seed-Wert ist ein eingefrorenes Literal und wird bewusst NICHT aus @ecad/core
 * importiert. „Neu“ legt nichts davon an.
 */

const PLC_SETTINGS_V8 = {
  addressStyle: 'german',
};

export const plcAndBus: Migration = {
  version: 8,
  name: 'plc_and_bus',
  up(ctx) {
    ctx.exec(`
      CREATE TABLE plc_station (
        id             TEXT PRIMARY KEY,
        name           TEXT NOT NULL,
        controller_id  TEXT REFERENCES plc_station (id) DEFERRABLE INITIALLY DEFERRED,
        data           TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX plc_station_by_name ON plc_station (name);
      CREATE INDEX plc_station_by_controller ON plc_station (controller_id) WHERE controller_id IS NOT NULL;

      CREATE TABLE plc_module (
        id          TEXT PRIMARY KEY,
        device_id   TEXT NOT NULL REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED,
        station_id  TEXT REFERENCES plc_station (id) DEFERRABLE INITIALLY DEFERRED,
        rack        INTEGER NOT NULL,
        slot        INTEGER NOT NULL,
        data        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX plc_module_by_device ON plc_module (device_id);
      CREATE INDEX plc_module_by_slot ON plc_module (station_id, rack, slot);

      CREATE TABLE plc_channel (
        id          TEXT PRIMARY KEY,
        module_id   TEXT NOT NULL REFERENCES plc_module (id) DEFERRABLE INITIALLY DEFERRED,
        sort_index  INTEGER NOT NULL,
        name        TEXT NOT NULL,
        data        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX plc_channel_by_name ON plc_channel (module_id, name);
      CREATE INDEX plc_channel_by_module ON plc_channel (module_id, sort_index);

      CREATE TABLE bus_network (
        id    TEXT PRIMARY KEY,
        name  TEXT NOT NULL,
        data  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX bus_network_by_name ON bus_network (name);

      CREATE TABLE bus_node (
        id          TEXT PRIMARY KEY,
        network_id  TEXT NOT NULL REFERENCES bus_network (id) DEFERRABLE INITIALLY DEFERRED,
        device_id   TEXT NOT NULL REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED,
        data        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX bus_node_by_member ON bus_node (network_id, device_id);
      CREATE INDEX bus_node_by_device ON bus_node (device_id);
    `);

    ctx.run("UPDATE project_settings SET data = json_set(data, '$.plc', json(?)) WHERE id = 1", [
      JSON.stringify(PLC_SETTINGS_V8),
    ]);
  },
};
