import type { CabinetPartRef } from '../contracts/cabinet';
import type { CabinetIssue } from '../contracts/cabinetLayout';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';

/**
 * Parameters of the message texts `ruleCheck.cabinet.<code>`, used by the rule check and by the cabinet window:
 * `name` (cabinet or „cabinet, surface“), `devices` (designations, rail and duct names), `device` (only
 * `notPlaced`), `number` (overshoot), `numbers` (two lengths, „a / b“).
 */
export interface CabinetIssueTexts {
  /** Designation of a device as the caller shows it. */
  readonly device: (deviceId: EntityId) => string;
  /** A length in 1/100 mm as millimetres. */
  readonly millimetres: (value: number) => string;
}

export function cabinetIssueParams(
  state: DocumentState,
  issue: CabinetIssue,
  texts: CabinetIssueTexts,
): Readonly<Record<string, string>> {
  const cabinet = state.cabinets.get(issue.cabinetId)?.name ?? '';
  const surface = issue.surfaceId === null ? undefined : state.cabinetSurfaces.get(issue.surfaceId);
  const name = surface === undefined ? cabinet : `${cabinet}, ${surface.name}`;

  const partName = (part: CabinetPartRef): string => {
    switch (part.type) {
      case 'rail':
        return state.cabinetRails.get(part.id)?.name ?? '';
      case 'duct':
        return state.cabinetDucts.get(part.id)?.name ?? '';
      case 'placement': {
        // A placement of the drag preview does not exist yet (`previewPlacementId`).
        const deviceId =
          state.cabinetPlacements.get(part.id)?.deviceId ??
          (part.id.startsWith('preview:') ? part.id.slice('preview:'.length) : undefined);
        return deviceId === undefined ? '' : texts.device(deviceId);
      }
    }
  };
  // Devices first, then rails and ducts.
  const devices = [
    ...issue.parts.filter((p) => p.type === 'placement'),
    ...issue.parts.filter((p) => p.type !== 'placement'),
  ]
    .map(partName)
    .join(', ');
  const mm = (key: string): string => {
    const value = issue.params[key];
    return typeof value === 'number' ? texts.millimetres(value) : '?';
  };

  switch (issue.code) {
    case 'notPlaced':
      return { name, device: issue.deviceIds.map(texts.device).join(', ') };
    case 'outsideSurface':
    case 'beyondRail':
      return { name, devices, number: mm('excess') };
    case 'clearance':
      return { name, devices, numbers: `${mm('actual')} / ${mm('required')}` };
    case 'depthExceeded':
      return { name, devices, numbers: `${mm('actual')} / ${mm('available')}` };
    default:
      return { name, devices };
  }
}
