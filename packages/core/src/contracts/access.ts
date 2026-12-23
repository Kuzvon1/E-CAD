import type { ChangeSet } from './changes';
import type { DocumentState } from './commands';
import type { EcadResult } from './errors';

/**
 * Rollen und Bearbeitungsschutz (M10). Entscheidung: docs/adr/0062-rollen-als-schutz-vor-versehen.md.
 *
 * SCHUTZ VOR VERSEHEN, KEINE SICHERHEITSGRENZE: Ohne Server und Anmeldung kann jeder, der die Datei hat, sie
 * ändern. Der Name ist eine Selbstauskunft. Es gibt keine Passwörter. Die Oberfläche sagt das im Fenster
 * „Rollen“ und verwendet nicht die Wörter sicher, geschützt vor Zugriff oder Berechtigung.
 */

export const ProjectRoles = ['lead', 'editor', 'checker', 'viewer'] as const;
export type ProjectRole = (typeof ProjectRoles)[number];

export const ProjectCapabilities = [
  'edit',
  'check',
  'release',
  'manageRules',
  'manageRoles',
] as const;
export type ProjectCapability = (typeof ProjectCapabilities)[number];

export const RoleCapabilities: Readonly<Record<ProjectRole, readonly ProjectCapability[]>> = {
  lead: ['edit', 'check', 'release', 'manageRules', 'manageRoles'],
  editor: ['edit'],
  checker: ['check'],
  viewer: [],
};

export interface ProjectMember {
  /** Vergleich nach Trimmen ohne Groß-/Kleinschreibung; eindeutig. */
  readonly name: string;
  readonly role: ProjectRole;
}

/** `ProjectSettings.access`. */
export interface AccessSettings {
  readonly enabled: boolean;
  /** Bei `enabled` mindestens eine Person mit `lead`. */
  readonly members: readonly ProjectMember[];
  /** Für Namen, die nicht in der Liste stehen. */
  readonly defaultRole: ProjectRole;
}

export const DefaultAccessSettings: AccessSettings = {
  enabled: false,
  members: [],
  defaultRole: 'editor',
};

export const AccessLimits = { nameMaxLength: 100, maxMembers: 200 } as const;

export interface EditActor {
  /** App-Einstellung `userName`; '' = nicht angegeben. */
  readonly name: string;
  /** Für diese Sitzung bewusst aufgehoben („Trotzdem bearbeiten“). Hebt nur Rollen auf, nicht die Freigabe. */
  readonly roleOverride: boolean;
}

/** core `resolveRole`: `enabled = false` → `lead`. */
export type ResolveRole = (settings: AccessSettings, name: string) => ProjectRole;

/**
 * core `checkEditAllowed`: einzige Stelle, die über eine Änderung entscheidet, auch für Undo, Redo, Import und
 * Zusammenführen. Fehler `INVALID_DOCUMENT_CHANGE` mit `params.reason`:
 * - `revisionReleased`, `revisionChecked`: erst neue Revision beginnen bzw. zurück in Bearbeitung. Ausgenommen
 *   sind Änderungen nur an `revision`, `exchangeState` und `ruleException`.
 * - `roleNotAllowed` mit `params.capability`.
 */
export type CheckEditAllowed = (
  state: DocumentState,
  changeSet: ChangeSet,
  actor: EditActor,
) => EcadResult<null>;

// ---------------------------------------------------------------------------
// Hinweis „schon geöffnet“ (Netzlaufwerk)
// ---------------------------------------------------------------------------

/**
 * Datei `<Name>.ecad.lock` neben dem Projekt, nur ein Hinweis. Fehlt das Schreibrecht, öffnet das Projekt ohne sie.
 * Nur Main liest und schreibt; `token` unterscheidet die eigene von fremden Dateien.
 */
export interface OpenNoticeFile {
  readonly format: typeof OpenNotice.format;
  readonly formatVersion: number;
  readonly token: string;
  readonly userName: string;
  readonly hostName: string;
  /** ISO-8601 UTC. */
  readonly openedAt: string;
  readonly refreshedAt: string;
}

export const OpenNotice = {
  format: 'ecad-studio.open-notice',
  version: 1,
  suffix: '.lock',
  maxFileBytes: 4_096,
  refreshMs: 60_000,
  /** Älter → Rückfrage nennt sie „vermutlich übrig geblieben“; gelöscht wird nie ohne Wahl des Anwenders. */
  staleAfterMs: 5 * 60_000,
} as const;
