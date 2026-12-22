import type { Command } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { ProjectSymbol, SymbolDefinition } from '../contracts/symbol';
import { ok } from '../result';
import { ChangeBuilder } from './builder';
import { failResult, isKeptPlacementKey } from './helpers';
import { WireDraft, reconcileWires } from './wireSupport';
import { canonicalEquals } from '../model/canonical';
import { resolveStripSlots } from '../rules/stripRules';
import { withoutAssignments } from './stripSupport';
import { resolvePlcSlots } from '../plc/slots';
import { withoutChannels } from './plcSupport';

/**
 * Entfernt Überschreibungen für Anschluss-IDs und Textplatzhalter, die die Definition nicht mehr kennt
 * (reservierte Querverweis-Schlüssel bleiben).
 */
function cleanOverrides(
  b: ChangeBuilder,
  symbolId: EntityId,
  def: SymbolDefinition,
  previous: SymbolDefinition | undefined,
): void {
  const connections = new Set(def.connections.map((c) => c.id));
  const slots = new Set(def.textSlots.map((s) => s.key));
  for (const inst of b.instancesOfSymbol(symbolId)) {
    const names = Object.entries(inst.connectionNames).filter(([k]) => connections.has(k));
    const placements = Object.entries(inst.textPlacements).filter(([k]) =>
      isKeptPlacementKey(slots, k),
    );
    if (
      names.length !== Object.keys(inst.connectionNames).length ||
      placements.length !== Object.keys(inst.textPlacements).length
    ) {
      b.putObject({
        ...inst,
        connectionNames: Object.fromEntries(names),
        textPlacements: Object.fromEntries(placements),
      });
    }
  }
  // Leistenzuordnung (M5): bleibt, solange die Slots gleich bleiben; sonst entfällt sie (lose Klemme)
  if (
    previous !== undefined &&
    !canonicalEquals(resolveStripSlots(previous), resolveStripSlots(def))
  ) {
    for (const inst of b.instancesOfSymbol(symbolId)) {
      if (inst.stripAssignments !== undefined) b.putObject(withoutAssignments(inst));
    }
  }
  // Kanalzuordnung (M7): ebenso
  if (previous !== undefined && !canonicalEquals(resolvePlcSlots(previous), resolvePlcSlots(def))) {
    for (const inst of b.instancesOfSymbol(symbolId)) {
      if (inst.channelAssignments !== undefined) b.putObject(withoutChannels(inst));
    }
  }
}

/** Symbol-Editor: Projektsymbol anlegen oder vorhandenes (gleiche ID) ersetzen. */
export function upsertProjectSymbol(symbol: ProjectSymbol): Command {
  return {
    labelKey: 'commands.upsertProjectSymbol',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      b.putSymbol(symbol);
      const previous = state.projectSymbols.get(symbol.id);
      if (previous !== undefined) {
        cleanOverrides(b, symbol.id, symbol.definition, previous.definition);
        // Pflicht 4 (wiringEditing.ts): entfallene Anschlüsse → freie Enden, verschobene ziehen nach
        reconcileWires(new WireDraft(b));
      }
      return ok(b.build());
    },
  };
}

/** Löscht nur unbenutzte Projektsymbole. */
export function deleteProjectSymbols(ids: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.deleteProjectSymbols',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      for (const id of new Set(ids)) {
        if (b.symbol(id) === undefined) return failResult('unknownSymbol', { id });
        if (b.instancesOfSymbol(id).length > 0) return failResult('symbolInUse', { id });
        b.removeSymbol(id);
      }
      return ok(b.build());
    },
  };
}

/** Ersetzt Projektsymbol-Definitionen durch neuere Bibliotheksstände. */
export function updateProjectSymbolsFromLibrary(
  updates: readonly {
    readonly projectSymbolId: EntityId;
    readonly libraryVersion: string;
    readonly definition: SymbolDefinition;
    readonly connectionGrid?: number;
  }[],
): Command {
  return {
    labelKey: 'commands.updateProjectSymbolsFromLibrary',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const seen = new Set<EntityId>();
      for (const u of updates) {
        if (seen.has(u.projectSymbolId))
          return failResult('duplicateSymbol', { id: u.projectSymbolId });
        seen.add(u.projectSymbolId);
        const s = b.symbol(u.projectSymbolId);
        if (s === undefined) return failResult('unknownSymbol', { id: u.projectSymbolId });
        if (s.definition.key !== u.definition.key) {
          return failResult('symbolKeyMismatch', { id: u.projectSymbolId });
        }
        b.putSymbol({
          ...s,
          libraryVersion: u.libraryVersion,
          connectionGrid: u.connectionGrid ?? s.connectionGrid,
          definition: u.definition,
        });
        cleanOverrides(b, s.id, u.definition, s.definition);
      }
      // Pflicht 4 (wiringEditing.ts)
      reconcileWires(new WireDraft(b));
      return ok(b.build());
    },
  };
}
