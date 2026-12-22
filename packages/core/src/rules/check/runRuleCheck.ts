import type {
  RuleCheckReport,
  RuleCode,
  RuleMessage,
  RuleSeverity,
  RuleTarget,
  RunRuleCheck,
} from '../../contracts/ruleCheck';
import { RuleCodes, RuleSeverities } from '../../contracts/ruleCheck';
import { RuleDefinitions } from '../ruleDefinitions';
import { checkArticleAccessoryMissing } from './articleAccessoryMissing';
import { checkArticleCableLengthMissing } from './articleCableLengthMissing';
import { checkArticleDeviceWithoutArticle } from './articleDeviceWithoutArticle';
import { checkArticleEndPlateWithoutArticle } from './articleEndPlateWithoutArticle';
import { checkArticleUnusedProjectArticle } from './articleUnusedProjectArticle';
import { checkCabinetDuctOverfilled } from './cabinetDuctOverfilled';
import {
  checkCabinetBeyondRail,
  checkCabinetClearance,
  checkCabinetDepthExceeded,
  checkCabinetDuctOverlap,
  checkCabinetLocationMismatch,
  checkCabinetNotPlaced,
  checkCabinetOutsideSurface,
  checkCabinetOverlap,
  checkCabinetPlcSlotOrder,
  checkCabinetSizeMissing,
} from './cabinetRules';
import { checkCableColorMismatch } from './cableColorMismatch';
import { checkCableCoreConflict } from './cableCoreConflict';
import { checkCableCoreUsedTwice } from './cableCoreUsedTwice';
import { checkCableCrossSectionMismatch } from './cableCrossSectionMismatch';
import { checkConnectionOffGrid } from './connectionOffGrid';
import { checkConnectionOpen } from './connectionOpen';
import { type CheckContext, createCheckContext, type RuleCheckFunction } from './context';
import { checkContinuationUnpaired } from './continuationUnpaired';
import { checkDeviceDuplicateConnectionName } from './deviceDuplicateConnectionName';
import { checkDeviceDuplicateProductCode } from './deviceDuplicateProductCode';
import { checkDeviceMissingDesignation } from './deviceMissingDesignation';
import { checkDeviceSecondaryWithoutMain } from './deviceSecondaryWithoutMain';
import { checkJunctionCrossWithoutDot } from './junctionCrossWithoutDot';
import { checkNetPotentialsMerged } from './netPotentialsMerged';
import { checkNetShortCircuit } from './netShortCircuit';
import { checkNetWithoutPins } from './netWithoutPins';
import {
  checkPlcChannelUsedTwice,
  checkPlcChannelWithoutAddress,
  checkPlcChannelWithoutDevice,
  checkPlcDuplicateAddress,
  checkPlcDuplicateNodeAddress,
  checkPlcDuplicateSlot,
  checkPlcSymbolNotAssigned,
  checkPlcTypeMismatch,
  checkPlcVoltageMismatch,
} from './plcRules';
import { checkPotentialUnused } from './potentialUnused';
import { checkTerminalNotInStrip } from './terminalNotInStrip';
import { checkTerminalWithoutRepresentation } from './terminalWithoutRepresentation';
import { checkWireCrossesAnchor } from './wireCrossesAnchor';
import { checkWireNotOrthogonal } from './wireNotOrthogonal';
import { checkWireNumberDuplicate } from './wireNumberDuplicate';
import { checkWireNumberInconsistent } from './wireNumberInconsistent';
import { checkWireOpenEnd } from './wireOpenEnd';
import { checkWireOverlap } from './wireOverlap';

/** Eine Prüffunktion je Code (vollständig, der Typ erzwingt es). */
export const RuleCheckFunctions: Readonly<Record<RuleCode, RuleCheckFunction>> = Object.freeze({
  'connection.open': checkConnectionOpen,
  'connection.offGrid': checkConnectionOffGrid,
  'wire.openEnd': checkWireOpenEnd,
  'wire.crossesAnchor': checkWireCrossesAnchor,
  'wire.overlap': checkWireOverlap,
  'wire.notOrthogonal': checkWireNotOrthogonal,
  'junction.crossWithoutDot': checkJunctionCrossWithoutDot,
  'net.shortCircuit': checkNetShortCircuit,
  'net.potentialsMerged': checkNetPotentialsMerged,
  'net.withoutPins': checkNetWithoutPins,
  'continuation.unpaired': checkContinuationUnpaired,
  'potential.unused': checkPotentialUnused,
  'device.duplicateProductCode': checkDeviceDuplicateProductCode,
  'device.missingDesignation': checkDeviceMissingDesignation,
  'device.duplicateConnectionName': checkDeviceDuplicateConnectionName,
  'wireNumber.inconsistent': checkWireNumberInconsistent,
  'wireNumber.duplicate': checkWireNumberDuplicate,
  'device.secondaryWithoutMain': checkDeviceSecondaryWithoutMain,
  'terminal.notInStrip': checkTerminalNotInStrip,
  'terminal.withoutRepresentation': checkTerminalWithoutRepresentation,
  'cable.coreUsedTwice': checkCableCoreUsedTwice,
  'cable.coreConflict': checkCableCoreConflict,
  'cable.crossSectionMismatch': checkCableCrossSectionMismatch,
  'cable.colorMismatch': checkCableColorMismatch,
  'article.deviceWithoutArticle': checkArticleDeviceWithoutArticle,
  'article.accessoryMissing': checkArticleAccessoryMissing,
  'article.cableLengthMissing': checkArticleCableLengthMissing,
  'article.endPlateWithoutArticle': checkArticleEndPlateWithoutArticle,
  'article.unusedProjectArticle': checkArticleUnusedProjectArticle,
  'plc.duplicateAddress': checkPlcDuplicateAddress,
  'plc.channelUsedTwice': checkPlcChannelUsedTwice,
  'plc.typeMismatch': checkPlcTypeMismatch,
  'plc.voltageMismatch': checkPlcVoltageMismatch,
  'plc.channelWithoutAddress': checkPlcChannelWithoutAddress,
  'plc.channelWithoutDevice': checkPlcChannelWithoutDevice,
  'plc.symbolNotAssigned': checkPlcSymbolNotAssigned,
  'plc.duplicateSlot': checkPlcDuplicateSlot,
  'plc.duplicateNodeAddress': checkPlcDuplicateNodeAddress,
  'cabinet.overlap': checkCabinetOverlap,
  'cabinet.outsideSurface': checkCabinetOutsideSurface,
  'cabinet.beyondRail': checkCabinetBeyondRail,
  'cabinet.clearance': checkCabinetClearance,
  'cabinet.depthExceeded': checkCabinetDepthExceeded,
  'cabinet.sizeMissing': checkCabinetSizeMissing,
  'cabinet.notPlaced': checkCabinetNotPlaced,
  'cabinet.locationMismatch': checkCabinetLocationMismatch,
  'cabinet.ductOverlap': checkCabinetDuctOverlap,
  'cabinet.plcSlotOrder': checkCabinetPlcSlotOrder,
  'cabinet.ductOverfilled': checkCabinetDuctOverfilled,
});

/** i18n-Schlüssel des Meldungstexts (`ruleCheck.` + Code). */
export const ruleMessageKey = (code: RuleCode): string => `ruleCheck.${code}`;

/** i18n-Schlüssel der Kurzbeschreibung einer Regel (`ruleCheck.description.` + Code). */
export const ruleDescriptionKey = (code: RuleCode): string => `ruleCheck.description.${code}`;

const targetId = (t: RuleTarget): string => {
  switch (t.type) {
    case 'object':
      return t.connectionId === undefined ? t.objectId : `${t.objectId}:${t.connectionId}`;
    case 'device':
      return t.deviceId;
    case 'potential':
      return t.potentialId;
    case 'article':
      return t.articleId;
    case 'cabinetPart':
      return t.part.id;
  }
};

/** Stabiler Schlüssel: Code + `|` + sortierte, eindeutige Ziel-IDs (mit Anschluss-ID) durch `|` getrennt. */
export function ruleMessageKeyOf(code: RuleCode, targets: readonly RuleTarget[]): string {
  const ids = [...new Set(targets.map(targetId))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return [code, ...ids].join('|');
}

/** Seitenindex des ersten Ziels (Betriebsmittel: erste Darstellung; Potenzial: nach allen Seiten). */
function sortPage(ctx: CheckContext, target: RuleTarget | undefined): number {
  if (target === undefined) return Infinity;
  switch (target.type) {
    case 'object':
      return ctx.pageIndex(target.pageId);
    case 'device': {
      const first = ctx.state.getDeviceObjectIds(target.deviceId)[0];
      const o = first === undefined ? undefined : ctx.state.pageObjects.get(first);
      return o === undefined ? Infinity : ctx.pageIndex(o.pageId);
    }
    case 'potential':
    case 'article':
    case 'cabinetPart':
      return Infinity;
  }
}

const severityRank: Readonly<Record<RuleSeverity, number>> = { error: 0, warning: 1, info: 2 };
const codeRank = new Map<RuleCode, number>(RuleCodes.map((c, i) => [c, i]));

/**
 * Contract `RunRuleCheck` (ADR 0022): rein und deterministisch. Ablauf je aktivierter Regel:
 * Befunde sammeln, Schwere festlegen (Option `severity`, sofern sie vom Standard der Regel
 * abweicht > fachliche Schwere des Befunds > Standard aus `RuleDefinitions`; eine Option gleich dem
 * Standard ändert nichts, damit z. B. die PE/0-V-Herabstufung erhalten bleibt, ADR 0022 Nachtrag), bei Seitenauswahl nur Befunde mit Bezug zu einer geprüften Seite
 * (projektweite Befunde ohne Seitenbezug bleiben), dann sortieren nach Schwere, Seite (Seitenbaum),
 * Code (Reihenfolge `RuleCodes`) und Schlüssel.
 */
export const runRuleCheck: RunRuleCheck = (input, options = {}) => {
  const ctx = createCheckContext(input, options.pageIds);
  const filter = options.pageIds === undefined ? null : new Set(options.pageIds);
  const rows: { message: RuleMessage; page: number }[] = [];
  for (const code of RuleCodes) {
    const definition = RuleDefinitions[code];
    if (!(options.enabled?.[code] ?? definition.enabledByDefault)) continue;
    const option = options.severity?.[code];
    // Nur eine vom Standard abweichende Schwere übersteuert die befundspezifische (ADR 0022 Nachtrag).
    const forced = option === definition.defaultSeverity ? undefined : option;
    for (const f of RuleCheckFunctions[code](ctx)) {
      if (f.targets.length === 0) continue;
      if (filter !== null && f.pageIds !== undefined && !f.pageIds.some((p) => filter.has(p)))
        continue;
      const message: RuleMessage = {
        code,
        severity: forced ?? f.severity ?? definition.defaultSeverity,
        messageKey: f.messageKey ?? ruleMessageKey(code),
        params: f.params,
        targets: f.targets,
        key: ruleMessageKeyOf(code, f.targets),
      };
      rows.push({ message, page: sortPage(ctx, f.targets[0]) });
    }
  }
  rows.sort(
    (a, b) =>
      severityRank[a.message.severity] - severityRank[b.message.severity] ||
      (a.page === b.page ? 0 : a.page < b.page ? -1 : 1) ||
      (codeRank.get(a.message.code) ?? 0) - (codeRank.get(b.message.code) ?? 0) ||
      (a.message.key < b.message.key ? -1 : a.message.key > b.message.key ? 1 : 0),
  );
  const counts = Object.fromEntries(RuleSeverities.map((s) => [s, 0])) as Record<
    RuleSeverity,
    number
  >;
  for (const r of rows) counts[r.message.severity]++;
  const report: RuleCheckReport = { messages: rows.map((r) => r.message), counts };
  return report;
};
