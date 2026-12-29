import { createdEntityIds, ecadError, ok, placePlcSymbol, upsertProjectSymbol } from '@ecad/core';
import type {
  ChangeSet,
  Command,
  EcadResult,
  EntityId,
  PlcChannelTarget,
  SymbolRotation,
  SymbolSource,
  Vec2,
} from '@ecad/core/contracts';
import type { DocumentAdapter } from '../document/DocumentAdapter';
import { runSteps } from './stripPlacement';

/** Baugruppen- und Kanalwahl beim Platzieren eines SPS-Symbols (M7). */
export interface PlcPlacement {
  readonly moduleId: EntityId;
  readonly channels: PlcChannelTarget;
  readonly allowOccupied?: boolean | undefined;
}

export interface PlcRepresentationInput {
  readonly pageId: EntityId;
  readonly source: SymbolSource;
  readonly position: Vec2;
  readonly rotation: SymbolRotation;
  readonly mirrored: boolean;
  readonly plc: PlcPlacement;
  /** M13: Einsetzen und Verbinden im selben Undo-Schritt. */
  readonly wire?: ((objectId: EntityId) => Command | null) | undefined;
}

export interface PlcRepresentationResult {
  readonly objectId: EntityId;
  readonly deviceId: EntityId;
  readonly changes: ChangeSet;
}

/**
 * Setzt ein SPS-Symbol an eine Baugruppe (`placePlcSymbol`). Ein Bibliothekssymbol, das noch nicht im
 * Projekt ist, wird in derselben Transaktion übernommen (ein Undo-Schritt).
 */
export function placePlcRepresentation(
  adapter: Pick<DocumentAdapter, 'beginTransaction' | 'state'>,
  input: PlcRepresentationInput,
): EcadResult<PlcRepresentationResult> {
  const state = adapter.state;
  if (state === null) return { ok: false, error: ecadError('NO_PROJECT_OPEN') };
  const src = input.source;
  let projectSymbolId: EntityId | null =
    src.type === 'project'
      ? src.projectSymbolId
      : (state.findProjectSymbol(src.libraryId, src.definition.key)?.id ?? null);
  let objectId = null as EntityId | null;
  const done = runSteps(adapter, 'commands.placePlcSymbol', (execute) => {
    if (projectSymbolId === null && src.type === 'library') {
      const id = crypto.randomUUID();
      const upsert = execute(
        upsertProjectSymbol({
          id,
          libraryId: src.libraryId,
          libraryVersion: src.libraryVersion,
          connectionGrid: src.connectionGrid,
          definition: src.definition,
        }),
      );
      if (!upsert.ok) return upsert;
      projectSymbolId = id;
    }
    if (projectSymbolId === null) return { ok: false, error: ecadError('VALIDATION_FAILED') };
    const placed = execute(
      placePlcSymbol({
        pageId: input.pageId,
        projectSymbolId,
        position: input.position,
        rotation: input.rotation,
        mirrored: input.mirrored,
        moduleId: input.plc.moduleId,
        channels: input.plc.channels,
        allowOccupied: input.plc.allowOccupied,
      }),
    );
    if (!placed.ok) return placed;
    objectId = createdEntityIds(placed.value, 'pageObject')[0] ?? null;
    const second = objectId === null ? null : input.wire?.(objectId);
    if (second !== null && second !== undefined) {
      const wired = execute(second);
      if (!wired.ok) return wired;
    }
    return ok(undefined);
  });
  if (!done.ok) return done;
  const object = objectId === null ? undefined : adapter.state?.pageObjects.get(objectId);
  if (object?.kind !== 'symbol' || object.deviceId === null) {
    return { ok: false, error: ecadError('INTERNAL') };
  }
  return ok({ objectId: object.id, deviceId: object.deviceId, changes: done.value });
}
