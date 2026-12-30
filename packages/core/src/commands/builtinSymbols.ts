import type { DocumentState } from '../contracts/commands';
import type { ClipboardPayload } from '../contracts/editing';
import {
  ProjectSymbolLibraryId,
  type ProjectSymbol,
  type SymbolDefinition,
  type SymbolLibraryFile,
} from '../contracts/symbol';
import type { OwnSymbolNotice } from '../contracts/macro';
import { canonicalEquals } from '../model/canonical';
import { resolveBridgedConnections, resolvePotentialPaths } from '../rules/connectivityRules';
import { resolveContactKind } from '../rules/contactKind';
import { resolveContactPoles } from '../rules/contactPoles';

/**
 * Fremde Symbole unter der ID einer mitgelieferten Bibliothek (M11, Review W2): Aus einem Makro oder der
 * Zwischenablage darf kein Symbol eines mitgelieferten durch eines mit anderer Bedeutung ersetzen.
 */

/** Durchgänge mit ihrer Kontaktart (ADR 0090); sonst ginge die Angabe verloren, wenn die Katalogfassung gilt. */
const pathsWithKind = (d: SymbolDefinition): (readonly string[])[] =>
  (d.potentialPaths ?? []).map((path, i) => [
    `${[...path].sort().join(' ')} ${d.pathContactKinds?.[i] ?? ''}`,
  ]);

/** Alles, was Netzliste, Querverweise, Fachrichtung und Kanäle aus einem Symbol lesen. */
function behaviour(d: SymbolDefinition): unknown {
  const sorted = (list: readonly (readonly string[])[]): string[] =>
    list.map((group) => [...group].sort().join(' ')).sort();
  return {
    functionKind: d.functionKind,
    contactKind: resolveContactKind(d),
    representation: d.representation,
    connections: [...d.connections].sort((a, b) => (a.id < b.id ? -1 : 1)),
    bridged: sorted(resolveBridgedConnections(d)),
    paths: sorted(resolvePotentialPaths(d)),
    poles: resolveContactPoles(d),
    pathKinds: d.pathContactKinds === undefined ? undefined : sorted(pathsWithKind(d)),
  };
}

const sameBehaviour = (a: SymbolDefinition, b: SymbolDefinition): boolean =>
  canonicalEquals(behaviour(a), behaviour(b));

/**
 * Symbole der Nutzlast, die sich als mitgeliefert ausgeben: Hat das Projekt schon eines mit gleicher Bedeutung,
 * bleibt alles wie bisher; sonst gilt die Katalogfassung, wenn die Bedeutung übereinstimmt; sonst wird es ein
 * eigenes Projektsymbol (Schlüsselvergabe wie beim Einfügen).
 */
export function reconcileBuiltinSymbols(
  state: DocumentState,
  content: ClipboardPayload,
  libraries: readonly SymbolLibraryFile[],
): { content: ClipboardPayload; ownSymbols: OwnSymbolNotice[] } {
  const byId = new Map(libraries.map((l) => [l.libraryId, l] as const));
  const ownSymbols: OwnSymbolNotice[] = [];
  const projectSymbols = content.projectSymbols.map((s): ProjectSymbol => {
    const library = byId.get(s.libraryId);
    if (library === undefined) return s;
    const { key, name } = s.definition;
    const existing = state.findProjectSymbol(s.libraryId, key);
    if (existing !== undefined && sameBehaviour(existing.definition, s.definition)) return s;
    const entry = library.symbols.find((d) => d.key === key);
    if (entry !== undefined && sameBehaviour(entry, s.definition)) {
      return {
        ...s,
        libraryVersion: library.version,
        connectionGrid: library.connectionGrid,
        definition: entry,
      };
    }
    const reason = entry === undefined ? 'unknown' : 'differs';
    ownSymbols.push({ libraryId: s.libraryId, key, name, reason });
    return { ...s, libraryId: ProjectSymbolLibraryId, libraryVersion: '' };
  });
  return { content: { ...content, projectSymbols }, ownSymbols };
}
