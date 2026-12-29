import type { Command } from '../contracts/commands';
import type { CommandStep } from '../contracts/placementWiring';
import { applyChangeSet, composeChangeSets } from '../model/changes';
import { ok } from '../result';

/**
 * Mehrere Befehle als einer (Contract `sequenceCommands`, placementWiring.ts): jeder Schritt rechnet auf dem
 * Zwischenstand, das Ergebnis ist EIN ChangeSet und damit ein Undo-Schritt. Schlägt einer fehl, ändert sich
 * nichts.
 */
export function sequenceCommands(
  labelKey: string,
  first: Command,
  ...rest: readonly CommandStep[]
): Command {
  return {
    labelKey,
    prepare({ state, generateId }) {
      const head = first.prepare({ state, generateId });
      if (!head.ok) return head;
      let changes = head.value;
      let current = applyChangeSet(state, changes);
      if (!current.ok) return current;
      for (const step of rest) {
        const command = step(current.value, changes);
        if (command === null) continue;
        const next = command.prepare({ state: current.value, generateId });
        if (!next.ok) return next;
        changes = composeChangeSets(changes, next.value);
        current = applyChangeSet(current.value, next.value);
        if (!current.ok) return current;
      }
      return ok(changes);
    },
  };
}
