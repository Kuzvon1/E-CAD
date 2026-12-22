import { basename, join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  ProjectJsonFormat,
  type EcadResult,
  type Logger,
  type ProjectJsonExportResponse,
} from '@ecad/core/contracts';
import type { ProjectController } from '../project/ProjectController';
import type { MainIoClient } from '../worker/client';
import { applyProjectFolder, planProjectFolder, readProjectFolder } from './projectJsonFolder';

export interface ProjectJsonDialogs {
  /** Ordner, in dem `<Name>.ecadjson` entsteht, oder ein vorhandener `.ecadjson`-Ordner als Ziel. */
  pickJsonExportFolder(): Promise<string | null>;
  /** Der Ordner `<Name>.ecadjson` selbst. */
  pickJsonImportFolder(): Promise<string | null>;
  confirmOverwriteProject(change: ProjectFolderChange): Promise<boolean>;
}

/** Was der Export an einem vorhandenen Ordner ändert (Rückfrage). */
export interface ProjectFolderChange {
  readonly folderName: string;
  readonly projectName: string;
  readonly overwriteCount: number;
  readonly removeCount: number;
  /** Dateien, die liegen bleiben und den Import scheitern lassen. */
  readonly foreign: readonly string[];
  readonly otherProject: { readonly previousName: string } | null;
}

export interface ProjectJsonFiles {
  exportFolder(): Promise<EcadResult<ProjectJsonExportResponse>>;
  importFolder(): Promise<EcadResult<null>>;
}

const folderName = (name: string): string => {
  const cleaned = name
    // eslint-disable-next-line no-control-regex -- Steuerzeichen sind in Dateinamen ungültig
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
    .slice(0, 100);
  return `${cleaned.length > 0 ? cleaned : 'project'}.${ProjectJsonFormat.directoryExtension}`;
};

const directorySuffix = `.${ProjectJsonFormat.directoryExtension}`;

export function createProjectJsonFiles(deps: {
  readonly dialogs: ProjectJsonDialogs;
  readonly io: MainIoClient;
  readonly controller: Pick<ProjectController, 'exportContent' | 'importContent'>;
  readonly logger: Logger;
}): ProjectJsonFiles {
  return {
    async exportFolder() {
      const content = await deps.controller.exportContent();
      if (!content.ok) return content;
      const parent = await deps.dialogs.pickJsonExportFolder();
      if (parent === null) return err(ecadError('CANCELLED'));
      const files = await deps.io.run('writeProjectJson', content.value);
      if (!files.ok) return files;
      // Wer den Projektordner selbst wählt, meint ihn: kein zweiter darin.
      const root = basename(parent).toLowerCase().endsWith(directorySuffix)
        ? parent
        : join(parent, folderName(content.value.name));
      try {
        const plan = await planProjectFolder(root, files.value);
        if (!plan.ok) return plan;
        const { overwriteCount, write, remove, unchangedCount, foreign, otherProject } = plan.value;
        if (overwriteCount + remove.length + foreign.length > 0 || otherProject !== null) {
          const confirmed = await deps.dialogs.confirmOverwriteProject({
            folderName: basename(root),
            projectName: content.value.name,
            overwriteCount,
            removeCount: remove.length,
            foreign,
            otherProject,
          });
          if (!confirmed) return err(ecadError('CANCELLED'));
        }
        await applyProjectFolder(root, plan.value);
        return ok({
          directoryName: basename(root),
          writtenCount: write.length,
          unchangedCount,
          removedCount: remove.length,
        });
      } catch (cause) {
        deps.logger.warn('json export failed', { cause });
        return err(ecadError('SAVE_FAILED', { reason: 'exportWrite' }, 'write failed'));
      }
    },

    importFolder() {
      return deps.controller.importContent(async () => {
        const root = await deps.dialogs.pickJsonImportFolder();
        if (root === null) return err(ecadError('CANCELLED'));
        let files;
        try {
          files = await readProjectFolder(root);
        } catch (cause) {
          deps.logger.warn('json import: read failed', { cause });
          return err(ecadError('FILE_ACCESS_DENIED', undefined, 'read failed'));
        }
        return files.ok ? deps.io.run('readProjectJson', { files: files.value }) : files;
      });
    },
  };
}
