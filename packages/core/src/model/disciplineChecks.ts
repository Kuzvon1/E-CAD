import { AllowedRepresentations } from '../contracts/disciplines';
import type { PageDiscipline } from '../contracts/disciplines';
import type { PageObject } from '../contracts/document';
import type { SymbolDefinition } from '../contracts/symbol';
import { ValidationFailure } from './primitives';

/**
 * Invarianten der Fachrichtung (contracts/disciplines.ts), gemeinsam für Schreiben (`validateChangeSet`) und
 * Laden (`checkSnapshotIntegrity`). `definition`: Definition des Projektsymbols einer Instanz.
 */
export function checkObjectDiscipline(
  object: PageObject,
  discipline: PageDiscipline,
  definition: SymbolDefinition | undefined,
): void {
  if (
    object.kind === 'symbol' &&
    definition !== undefined &&
    !AllowedRepresentations[discipline].includes(definition.representation)
  ) {
    throw new ValidationFailure('representationNotAllowed', 'pageObject.symbolId');
  }
  if (discipline === 'electrical') return;
  const forbidden =
    object.kind === 'potentialConnector' || object.kind === 'cableDefinition'
      ? 'kind'
      : object.kind === 'wire' && object.cableCoreId !== undefined
        ? 'cableCoreId'
        : object.kind === 'symbol' && object.stripAssignments !== undefined
          ? 'stripAssignments'
          : object.kind === 'symbol' && object.channelAssignments !== undefined
            ? 'channelAssignments'
            : null;
  if (forbidden !== null) {
    throw new ValidationFailure('notOnThisPageKind', `pageObject.${forbidden}`);
  }
}

/** Objekte, die die Fachrichtung ihrer Seite festlegen. */
export const DisciplineBoundObjectKinds: ReadonlySet<PageObject['kind']> = new Set<
  PageObject['kind']
>(['symbol', 'wire', 'junction', 'continuation', 'potentialConnector', 'cableDefinition']);
