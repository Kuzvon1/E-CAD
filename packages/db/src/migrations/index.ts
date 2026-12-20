import type { Migration } from '@ecad/core';
import { initialSchema } from './0001_initial_schema';
import { documentModel } from './0002_document_model';
import { devicesAndSymbols } from './0003_devices_and_symbols';
import { wiresAndPotentials } from './0004_wires_and_potentials';
import { crossReferences } from './0005_cross_references';
import { terminalsAndCables } from './0006_terminals_and_cables';

/** Alle Migrationen in aufsteigender Reihenfolge. Neue Migrationen nur hinten anfügen. */
export const migrations: readonly Migration[] = [
  initialSchema,
  documentModel,
  devicesAndSymbols,
  wiresAndPotentials,
  crossReferences,
  terminalsAndCables,
];

export const CURRENT_SCHEMA_VERSION: number = migrations.reduce(
  (max, m) => Math.max(max, m.version),
  0,
);
