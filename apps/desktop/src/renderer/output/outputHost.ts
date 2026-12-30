/**
 * Gemeinsames der M15-Hosts in `App.tsx`: Eigenschaften und der Weg, auf dem Menü und Fenster sie ansprechen, ohne
 * `App.tsx` zu ändern. Jeder Host meldet sich mit `onOutputRequest` an und nimmt nur seine Anfragen.
 */
import type {
  EcadRendererApiM15,
  EntityId,
  OutputMenuCommand,
  Unsubscribe,
} from '@ecad/core/contracts';
import type { EditorController } from '../editor/EditorController';

export interface OutputHostProps {
  /** Die M15-Teile fehlen nur in Test-Attrappen. */
  readonly api: Partial<Pick<EcadRendererApiM15, 'images' | 'print' | 'userLibraries'>>;
  readonly controller: EditorController | null;
}

export type OutputRequest =
  /** Menübefehl (`file.print`, `insert.image`, Reiter, Bibliotheken). */
  | { readonly type: OutputMenuCommand }
  | { readonly type: 'editTemplate'; readonly templateId: EntityId }
  | { readonly type: 'openMacroWorkshop'; readonly macroId: string };

const listeners = new Set<(request: OutputRequest) => void>();

export function requestOutput(request: OutputRequest): void {
  for (const listener of [...listeners]) listener(request);
}

export function onOutputRequest(listener: (request: OutputRequest) => void): Unsubscribe {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
