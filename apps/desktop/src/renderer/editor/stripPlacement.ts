import {
  ecadError,
  ok,
  placeStripSymbol,
  sequenceCommands,
  upsertProjectSymbol,
  wirePlacedObjects,
} from '@ecad/core';
import type {
  ChangeSet,
  Command,
  DocumentState,
  EcadResult,
  EntityId,
  PlacementWiringLookup,
  PlacementWiringOptions,
  PlaceStripSymbolInput,
  StripEntryTarget,
  SymbolRotation,
  SymbolSource,
  Transaction,
  Vec2,
} from '@ecad/core/contracts';
import type { DocumentAdapter } from '../document/DocumentAdapter';

/** Leistenwahl beim Platzieren eines Klemmen-/Steckersymbols (Werkzeug „Klemme/Stecker platzieren“). */
export interface StripPlacement {
  readonly target: PlaceStripSymbolInput['strip'];
  /** Typ neuer Klemmen (`null` = ohne Typ). */
  readonly terminalTypeId?: EntityId | null | undefined;
  /** Ziel je Slot; fehlt → je Slot ein neuer Eintrag mit Vorschlagsnamen. */
  readonly entries?: readonly StripEntryTarget[] | undefined;
}

export interface StripRepresentationInput {
  readonly pageId: EntityId;
  readonly source: SymbolSource;
  readonly position: Vec2;
  readonly rotation: SymbolRotation;
  readonly mirrored: boolean;
  readonly strip: StripPlacement;
  /** M13: Einsetzen und Verbinden im selben Undo-Schritt. */
  readonly wire?: ((objectId: EntityId) => Command | null) | undefined;
}

export interface StripRepresentationResult {
  readonly objectId: EntityId;
  readonly deviceId: EntityId;
  readonly stripId: EntityId;
  readonly changes: ChangeSet;
}

/** Schritte in EINER Transaktion (ein Undo-Schritt); Fehler → alles zurück. */
export function runSteps(
  adapter: Pick<DocumentAdapter, 'beginTransaction'>,
  labelKey: string,
  steps: (execute: (command: Command) => EcadResult<ChangeSet>) => EcadResult<void>,
): EcadResult<ChangeSet> {
  const begun = adapter.beginTransaction(labelKey);
  if (!begun.ok) return begun;
  const tx: Transaction = begun.value;
  const run = steps((command) => tx.execute(command));
  if (!run.ok) {
    if (tx.isOpen) tx.rollback();
    return run;
  }
  return tx.commit();
}

const newSymbolSteps = (src: Extract<SymbolSource, { type: 'library' }>, id: EntityId): Command =>
  upsertProjectSymbol({
    id,
    libraryId: src.libraryId,
    libraryVersion: src.libraryVersion,
    connectionGrid: src.connectionGrid,
    definition: src.definition,
  });

const placeCommand = (input: StripRepresentationInput, projectSymbolId: EntityId): Command =>
  placeStripSymbol({
    pageId: input.pageId,
    projectSymbolId,
    position: input.position,
    rotation: input.rotation,
    mirrored: input.mirrored,
    strip: input.strip.target,
    entries: input.strip.entries,
    terminalTypeId: input.strip.terminalTypeId,
  });

/**
 * M13: derselbe Ablauf wie `placeStripRepresentation` als ein Befehl, für den Probelauf der Vorschau (nie
 * ausgeführt).
 */
export function stripProbeCommand(
  state: DocumentState,
  input: StripRepresentationInput,
  options: PlacementWiringOptions,
  lookup: PlacementWiringLookup,
): Command {
  const src = input.source;
  const known =
    src.type === 'project'
      ? src.projectSymbolId
      : state.findProjectSymbol(src.libraryId, src.definition.key)?.id;
  const id = known ?? crypto.randomUUID();
  const place = placeCommand(input, id);
  const first =
    known === undefined && src.type === 'library'
      ? sequenceCommands(place.labelKey, newSymbolSteps(src, id), () => place)
      : place;
  return sequenceCommands(first.labelKey, first, (_state, changes) => {
    const symbol = changes.changes.find(
      (c) => c.kind === 'pageObject' && c.before === null && c.after?.kind === 'symbol',
    );
    return symbol === undefined
      ? null
      : wirePlacedObjects({ objectIds: [symbol.id], ...options, lookup });
  });
}

/**
 * Setzt ein Klemmen-/Steckersymbol mit Leistenzuordnung (`placeStripSymbol`). Ein Bibliothekssymbol, das
 * noch nicht im Projekt ist, wird in derselben Transaktion übernommen (ein Undo-Schritt).
 */
export function placeStripRepresentation(
  adapter: Pick<DocumentAdapter, 'beginTransaction' | 'state'>,
  input: StripRepresentationInput,
): EcadResult<StripRepresentationResult> {
  const state = adapter.state;
  if (state === null) return { ok: false, error: ecadError('NO_PROJECT_OPEN') };
  const src = input.source;
  let projectSymbolId: EntityId | null =
    src.type === 'project'
      ? src.projectSymbolId
      : (state.findProjectSymbol(src.libraryId, src.definition.key)?.id ?? null);
  let objectId = null as EntityId | null;
  const done = runSteps(adapter, 'commands.placeStripSymbol', (execute) => {
    if (projectSymbolId === null && src.type === 'library') {
      const id = crypto.randomUUID();
      const upsert = execute(newSymbolSteps(src, id));
      if (!upsert.ok) return upsert;
      projectSymbolId = id;
    }
    if (projectSymbolId === null) return { ok: false, error: ecadError('VALIDATION_FAILED') };
    const placed = execute(placeCommand(input, projectSymbolId));
    if (!placed.ok) return placed;
    objectId =
      placed.value.changes.find(
        (c) => c.kind === 'pageObject' && c.before === null && c.after?.kind === 'symbol',
      )?.id ?? null;
    const second = objectId === null ? null : input.wire?.(objectId);
    if (second !== null && second !== undefined) {
      const wired = execute(second);
      if (!wired.ok) return wired;
    }
    return ok(undefined);
  });
  if (!done.ok) return done;
  const after = adapter.state;
  const object = objectId === null ? undefined : after?.pageObjects.get(objectId);
  if (after === null || object?.kind !== 'symbol' || object.deviceId === null) {
    return { ok: false, error: ecadError('INTERNAL') };
  }
  const strip = after.getStripByDevice(object.deviceId);
  if (strip === undefined) return { ok: false, error: ecadError('INTERNAL') };
  return ok({
    objectId: object.id,
    deviceId: object.deviceId,
    stripId: strip.id,
    changes: done.value,
  });
}
