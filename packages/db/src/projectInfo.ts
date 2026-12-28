import type { DatabaseSync } from 'node:sqlite';
import type { ProjectInfo } from '@ecad/core';

function asText(value: unknown, column: string): string {
  if (typeof value === 'string') return value;
  throw new Error(`Column ${column} is not text`);
}

/** Liest die Projektzeile; wirft, wenn sie fehlt oder unlesbar ist. */
export function readProjectInfo(db: DatabaseSync): ProjectInfo {
  const row = db
    .prepare(
      'SELECT project_id, name, description, created_at, modified_at, created_with_app_version FROM project WHERE id = 1',
    )
    .get();
  if (row === undefined) throw new Error('project row missing');
  return {
    projectId: asText(row['project_id'], 'project_id'),
    name: asText(row['name'], 'name'),
    description: asText(row['description'], 'description'),
    createdAt: asText(row['created_at'], 'created_at'),
    modifiedAt: asText(row['modified_at'], 'modified_at'),
    createdWithAppVersion: asText(row['created_with_app_version'], 'created_with_app_version'),
  };
}
