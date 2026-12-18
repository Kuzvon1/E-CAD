import type { Migration } from '@ecad/core';
import { initialSchema } from './0001_initial_schema';

/** Alle Migrationen in aufsteigender Reihenfolge. Neue Migrationen nur hinten anfügen. */
export const migrations: readonly Migration[] = [initialSchema];

export const CURRENT_SCHEMA_VERSION: number = migrations.reduce(
  (max, m) => Math.max(max, m.version),
  0,
);
