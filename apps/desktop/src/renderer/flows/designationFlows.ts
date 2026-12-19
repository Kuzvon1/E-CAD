import {
  assignDevice,
  createPropertyEditCommand,
  createStructureNode,
  deleteDevices,
  parseDeviceDesignation,
} from '@ecad/core';
import type {
  Command,
  DocumentState,
  EcadError,
  EntityId,
  PropertyEdit,
  PropertyTarget,
  StructureAspect,
  Transaction,
} from '@ecad/core/contracts';
import type { DocumentAdapter } from '../document/DocumentAdapter';

/** Rückfragen an den Anwender (Dialoge der Oberfläche). */
export interface DesignationFlowUi {
  /** „Kennzeichen existiert bereits – Symbol diesem Betriebsmittel zuordnen?“ */
  askAssign(existingLabel: string): Promise<boolean>;
  /** „Strukturknoten (z. B. =A1+S1) existieren nicht – anlegen?“ */
  askCreate(codes: readonly string[]): Promise<boolean>;
  showError(error: EcadError): void;
  /** Bezeichnung eines Betriebsmittels für die Rückfrage (z. B. `=A1-K1`). */
  labelOfDevice(state: DocumentState, deviceId: EntityId): string;
}

const reasonOf = (error: EcadError): string | null => {
  const reason = error.params?.['reason'];
  return typeof reason === 'string' ? reason : null;
};

const designationValue = (edits: readonly PropertyEdit[]): string | null => {
  const edit = edits.find((e) => e.key === 'device.designation');
  return edit !== undefined && typeof edit.value === 'string' ? edit.value : null;
};

/** Codes der Kennzeichnung, zu denen noch kein Strukturknoten existiert (in Reihenfolge der Kette). */
export function missingStructureCodes(
  state: DocumentState,
  text: string,
): readonly { aspect: StructureAspect; code: string }[] {
  const parsed = parseDeviceDesignation(text, state.settings.designationStyle);
  if (!parsed.ok) return [];
  const missing: { aspect: StructureAspect; code: string }[] = [];
  const walk = (aspect: StructureAspect, codes: readonly string[]): void => {
    let parent: EntityId | null = null;
    let broken = false;
    for (const code of codes) {
      let found: EntityId | undefined;
      if (!broken) {
        for (const node of state.structureNodes.values()) {
          if (node.aspect === aspect && node.parentId === parent && node.code === code) {
            found = node.id;
            break;
          }
        }
      }
      if (found === undefined) {
        broken = true;
        missing.push({ aspect, code });
      } else {
        parent = found;
      }
    }
  };
  walk('function', parsed.value.functionCodes);
  walk('location', parsed.value.locationCodes);
  return missing;
}

function withTransaction(
  adapter: DocumentAdapter,
  labelKey: string,
  steps: (tx: Transaction) => EcadError | null,
): EcadError | null {
  const begun = adapter.beginTransaction(labelKey);
  if (!begun.ok) return begun.error;
  const tx = begun.value;
  const failure = steps(tx);
  if (failure !== null) {
    tx.rollback();
    return failure;
  }
  const committed = tx.commit();
  return committed.ok ? null : committed.error;
}

function step(tx: Transaction, command: Command): EcadError | null {
  const result = tx.execute(command);
  return result.ok ? null : result.error;
}

/** Legt die fehlenden Knoten an (Funktions- und Ortsketten) innerhalb der Transaktion. */
function createChain(adapter: DocumentAdapter, tx: Transaction, text: string): EcadError | null {
  const state = adapter.state;
  if (state === null) return null;
  const parsed = parseDeviceDesignation(text, state.settings.designationStyle);
  if (!parsed.ok) return parsed.error;
  for (const [aspect, codes] of [
    ['function', parsed.value.functionCodes],
    ['location', parsed.value.locationCodes],
  ] as const) {
    let parent: EntityId | null = null;
    for (const code of codes) {
      const current: DocumentState | null = adapter.state;
      if (current === null) return null;
      let found: EntityId | undefined;
      for (const node of current.structureNodes.values()) {
        if (node.aspect === aspect && node.parentId === parent && node.code === code) {
          found = node.id;
          break;
        }
      }
      if (found === undefined) {
        const result = tx.execute(createStructureNode({ aspect, parentId: parent, code }));
        if (!result.ok) return result.error;
        found = result.value.changes.find((c) => c.kind === 'structureNode')?.id;
        if (found === undefined) return null;
      }
      parent = found;
    }
  }
  return null;
}

/**
 * Wendet Eigenschaftsänderungen als EIN Command an. Fachliche Rückfragen:
 * - doppeltes Kennzeichen bei Symbolen: „zuordnen?“ → Symbole wandern zum vorhandenen Betriebsmittel,
 *   danach verwaiste (darstellungslose) alte Betriebsmittel entfernen – alles ein Undo-Schritt;
 * - unbekannte Strukturknoten: „anlegen?“ → Knoten und Änderung in einer Transaktion.
 */
export async function applyPropertyEdit(
  adapter: DocumentAdapter,
  target: PropertyTarget,
  edits: readonly PropertyEdit[],
  ui: DesignationFlowUi,
): Promise<void> {
  const created = createPropertyEditCommand(target, edits);
  if (!created.ok) {
    ui.showError(created.error);
    return;
  }
  const command = created.value;
  const result = adapter.execute(command);
  if (result.ok) return;
  const error = result.error;
  const reason = reasonOf(error);
  const text = designationValue(edits);
  const state = adapter.state;
  if (state === null) return;

  if (reason === 'duplicateDesignation' && text !== null && target.type === 'objects') {
    const existingId = error.params?.['deviceId'];
    if (typeof existingId !== 'string') {
      ui.showError(error);
      return;
    }
    if (!(await ui.askAssign(ui.labelOfDevice(state, existingId)))) return;
    const symbolIds = target.ids.filter((id) => state.pageObjects.get(id)?.kind === 'symbol');
    const previous = new Set<EntityId>();
    for (const id of symbolIds) {
      const o = state.pageObjects.get(id);
      if (o?.kind === 'symbol' && o.deviceId !== null && o.deviceId !== existingId) {
        previous.add(o.deviceId);
      }
    }
    const failure = withTransaction(adapter, 'commands.assignDeviceAndCleanup', (tx) => {
      const assigned = step(
        tx,
        assignDevice(symbolIds, { type: 'existing', deviceId: existingId }),
      );
      if (assigned !== null) return assigned;
      const now = adapter.state;
      if (now === null || previous.size === 0) return null;
      const stillUsed = new Set<EntityId>();
      for (const o of now.pageObjects.values()) {
        if (o.kind === 'symbol' && o.deviceId !== null) stillUsed.add(o.deviceId);
      }
      const orphans = [...previous].filter((id) => !stillUsed.has(id) && now.devices.has(id));
      return orphans.length === 0 ? null : step(tx, deleteDevices(orphans));
    });
    if (failure !== null) ui.showError(failure);
    return;
  }

  if (reason === 'unknownStructureNode' && text !== null && error.params?.['code'] !== undefined) {
    const missing = missingStructureCodes(state, text);
    if (missing.length === 0) {
      ui.showError(error);
      return;
    }
    const labels = missing.map((m) => `${m.aspect === 'function' ? '=' : '+'}${m.code}`);
    if (!(await ui.askCreate(labels))) return;
    const failure = withTransaction(adapter, 'commands.createStructureAndEdit', (tx) => {
      const chain = createChain(adapter, tx, text);
      return chain ?? step(tx, command);
    });
    if (failure !== null) ui.showError(failure);
    return;
  }
  ui.showError(error);
}
