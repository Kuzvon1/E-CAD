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
  /** Ordner, in dem `<Name>.ecadjson` entsteht. */
  pickJsonExportFolder(): Promise<string | null>;
  /** Der Ordner `<Name>.ecadjson` selbst. */
  pickJsonImportFolder(): Promise<string | null>;
  confirmOverwriteFiles(count: number): Promise<boolean>;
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
      const root = join(parent, folderName(content.value.name));
      try {
        const plan = await planProjectFolder(root, files.value);
        if (!plan.ok) return plan;
        const { overwriteCount, write, remove, unchangedCount } = plan.value;
        if (overwriteCount > 0 && !(await deps.dialogs.confirmOverwriteFiles(overwriteCount))) {
          return err(ecadError('CANCELLED'));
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
