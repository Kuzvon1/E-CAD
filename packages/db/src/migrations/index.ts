import type { Migration } from '@ecad/core';
import { initialSchema } from './0001_initial_schema';
import { documentModel } from './0002_document_model';
import { devicesAndSymbols } from './0003_devices_and_symbols';
import { wiresAndPotentials } from './0004_wires_and_potentials';
import { crossReferences } from './0005_cross_references';
import { terminalsAndCables } from './0006_terminals_and_cables';
import { articlesAndReportPages } from './0007_articles_and_report_pages';
import { plcAndBus } from './0008_plc_and_bus';
import { cabinetLayout } from './0009_cabinet_layout';
import { qualityAndCollaboration } from './0010_quality_and_collaboration';
import { pageDisciplines } from './0011_page_disciplines';
import { articleFunctions } from './0012_article_functions';
import { images } from './0013_images';

/** Alle Migrationen in aufsteigender Reihenfolge. Neue Migrationen nur hinten anfügen. */
export const migrations: readonly Migration[] = [
  initialSchema,
  documentModel,
  devicesAndSymbols,
  wiresAndPotentials,
  crossReferences,
  terminalsAndCables,
  articlesAndReportPages,
  plcAndBus,
  cabinetLayout,
  qualityAndCollaboration,
  pageDisciplines,
  articleFunctions,
  images,
];

export const CURRENT_SCHEMA_VERSION: number = migrations.reduce(
  (max, m) => Math.max(max, m.version),
  0,
);
