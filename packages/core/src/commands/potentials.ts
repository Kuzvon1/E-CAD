import type { Command } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { PotentialDefinition } from '../contracts/wiring';
import { PotentialLimits } from '../contracts/wiring';
import type { PotentialPatch } from '../contracts/wiringEditing';
import { ok } from '../result';
import { ChangeBuilder } from './builder';
import { failResult } from './helpers';

/**
 * Potenzialdefinitionen (Entität `potential`, wiringEditing.ts): Name projektweit eindeutig
 * (Groß-/Kleinschreibung zählt), Löschen nur unbenutzter Potenziale.
 */

const NamePattern = new RegExp(PotentialLimits.namePattern);

/** Prüft einen Potenzialnamen im Entwurf (Muster, Eindeutigkeit). */
export function checkPotentialName(
  b: ChangeBuilder,
  name: string,
  exceptId?: EntityId,
): EcadResult<string> {
  if (name.length > PotentialLimits.nameMaxLength || !NamePattern.test(name)) {
    return failResult('invalidName');
  }
  if (b.findPotentialByName(name, exceptId) !== undefined) {
    return failResult('duplicatePotentialName', { name });
  }
  return ok(name);
}

export function createPotential(definition: Omit<PotentialDefinition, 'id'>): Command {
  return {
    labelKey: 'commands.createPotential',
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const named = checkPotentialName(b, definition.name);
      if (!named.ok) return named;
      b.putPotential({ ...definition, id: generateId() });
      return ok(b.build());
    },
  };
}

export function updatePotential(potentialId: EntityId, patch: PotentialPatch): Command {
  return {
    labelKey: 'commands.updatePotential',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const current = b.potential(potentialId);
      if (current === undefined) return failResult('unknownPotential', { id: potentialId });
      if (patch.name !== undefined && patch.name !== current.name) {
        const named = checkPotentialName(b, patch.name, potentialId);
        if (!named.ok) return named;
      }
      b.putPotential({ ...current, ...patch, id: potentialId });
      return ok(b.build());
    },
  };
}

export function deletePotentials(potentialIds: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.deletePotentials',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      for (const id of new Set(potentialIds)) {
        if (b.potential(id) === undefined) return failResult('unknownPotential', { id });
        if (state.getPotentialConnectorIds(id).length > 0) {
          return failResult('potentialInUse', { id });
        }
        b.removePotential(id);
      }
      return ok(b.build());
    },
  };
}
