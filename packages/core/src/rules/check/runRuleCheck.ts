import type {
  RuleCheckOptions,
  RuleCheckReport,
  RuleCode,
  RuleMessage,
  RuleSeverity,
  RuleTarget,
  RunRuleCheck,
} from '../../contracts/ruleCheck';
import { RuleCodes, RuleSeverities } from '../../contracts/ruleCheck';
import { RulesOnEveryPage } from '../../contracts/disciplines';
import { getElectricalObjectIds } from '../discipline';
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
import { createTargetFacts, withFingerprint } from './fingerprint';
import { checkDeviceCoilWithoutContacts } from './deviceCoilWithoutContacts';
import { checkDeviceMotorWithoutOverload } from './deviceMotorWithoutOverload';
import { checkPageSymbolOverlap } from './pageSymbolOverlap';
import { checkPageObjectOutsideSheet } from './pageObjectOutsideSheet';
import { checkPageEmpty } from './pageEmpty';
import { checkPageTitleMissing } from './pageTitleMissing';
import { checkWireCrossSectionMissing } from './wireCrossSectionMissing';
import { checkWireNumberMissing } from './wireNumberMissing';
import { checkPotentialVoltageMissing } from './potentialVoltageMissing';
import { checkPageTranslationMissing } from './pageTranslationMissing';
import { checkNormProtectiveConductorColor } from './normProtectiveConductorColor';
import { checkNormGreenYellowMisused } from './normGreenYellowMisused';
import { checkNormNeutralConductorColor } from './normNeutralConductorColor';
import { checkNormProtectiveConductorSwitched } from './normProtectiveConductorSwitched';
import { checkNormProtectiveTerminalMismatch } from './normProtectiveTerminalMismatch';
import { checkNormProtectiveCoreMismatch } from './normProtectiveCoreMismatch';
import { checkNormMixedVoltageInCable } from './normMixedVoltageInCable';
import { checkNormLetterCode } from './normLetterCode';
import { checkNormTextHeight } from './normTextHeight';
import { checkCustomRule } from './customRuleCheck';
import {
  checkArticleCabinetMaterialAmbiguous,
  checkArticleCabinetMaterialWithoutArticle,
} from './articleCabinetMaterial';
import {
  checkArticleConnectionNameUnknown,
  checkArticleContactKindMismatch,
  checkArticleContactsExceeded,
  checkArticleDuplicateConnectionName,
  checkArticleWithoutFunctions,
} from './articleFunctions';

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
  'article.cabinetMaterialWithoutArticle': checkArticleCabinetMaterialWithoutArticle,
  'article.cabinetMaterialAmbiguous': checkArticleCabinetMaterialAmbiguous,
  'article.contactsExceeded': checkArticleContactsExceeded,
  'article.connectionNameUnknown': checkArticleConnectionNameUnknown,
  'article.contactKindMismatch': checkArticleContactKindMismatch,
  'article.duplicateConnectionName': checkArticleDuplicateConnectionName,
  'article.withoutFunctions': checkArticleWithoutFunctions,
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
  'device.coilWithoutContacts': checkDeviceCoilWithoutContacts,
  'device.motorWithoutOverload': checkDeviceMotorWithoutOverload,
  'page.symbolOverlap': checkPageSymbolOverlap,
  'page.objectOutsideSheet': checkPageObjectOutsideSheet,
  'page.empty': checkPageEmpty,
  'page.titleMissing': checkPageTitleMissing,
  'wire.crossSectionMissing': checkWireCrossSectionMissing,
  'wire.numberMissing': checkWireNumberMissing,
  'potential.voltageMissing': checkPotentialVoltageMissing,
  'page.translationMissing': checkPageTranslationMissing,
  'norm.protectiveConductorColor': checkNormProtectiveConductorColor,
  'norm.greenYellowMisused': checkNormGreenYellowMisused,
  'norm.neutralConductorColor': checkNormNeutralConductorColor,
  'norm.protectiveConductorSwitched': checkNormProtectiveConductorSwitched,
  'norm.protectiveTerminalMismatch': checkNormProtectiveTerminalMismatch,
  'norm.protectiveCoreMismatch': checkNormProtectiveCoreMismatch,
  'norm.mixedVoltageInCable': checkNormMixedVoltageInCable,
  'norm.letterCode': checkNormLetterCode,
  'norm.textHeight': checkNormTextHeight,
  'custom.rule': checkCustomRule,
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
    case 'page':
      return t.pageId;
    case 'project':
      return 'project';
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
      // Elektrische Darstellungen zuerst: Zusätzliche Fluid- oder Übersichtsseiten ändern die Folge nicht.
      const first =
        getElectricalObjectIds(ctx.state, target.deviceId)[0] ??
        ctx.state.getDeviceObjectIds(target.deviceId)[0];
      const o = first === undefined ? undefined : ctx.state.pageObjects.get(first);
      return o === undefined ? Infinity : ctx.pageIndex(o.pageId);
    }
    case 'page':
      return ctx.pageIndex(target.pageId);
    case 'potential':
    case 'article':
    case 'cabinetPart':
    case 'project':
      return Infinity;
  }
}

const severityRank: Readonly<Record<RuleSeverity, number>> = { error: 0, warning: 1, info: 2 };
const codeRank = new Map<RuleCode, number>(RuleCodes.map((c, i) => [c, i]));

/** Bericht aus Meldungen: sortiert nach Schwere, Seite (Seitenbaum), Code, Schlüssel; mit Zählern. */
export function buildRuleReport(
  ctx: CheckContext,
  messages: readonly RuleMessage[],
): RuleCheckReport {
  const rows = messages.map((message) => ({ message, page: sortPage(ctx, message.targets[0]) }));
  rows.sort(
    (a, b) =>
      severityRank[a.message.severity] - severityRank[b.message.severity] ||
      (a.page === b.page ? 0 : a.page < b.page ? -1 : 1) ||
      (codeRank.get(a.message.code) ?? 0) - (codeRank.get(b.message.code) ?? 0) ||
      (a.message.key < b.message.key ? -1 : a.message.key > b.message.key ? 1 : 0),
  );
  const sorted = rows.map((r) => r.message);
  return { messages: sorted, counts: countSeverities(sorted) };
}

export function countSeverities(
  messages: readonly RuleMessage[],
): Readonly<Record<RuleSeverity, number>> {
  const counts = Object.fromEntries(RuleSeverities.map((s) => [s, 0])) as Record<
    RuleSeverity,
    number
  >;
  for (const m of messages) counts[m.severity]++;
  return counts;
}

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
  return buildRuleReport(ctx, collectRuleMessages(ctx, options));
};

const onEveryPage: ReadonlySet<RuleCode> = new Set(RulesOnEveryPage);

/** Meldungen aller aktiven Regeln, unsortiert. */
export function collectRuleMessages(ctx: CheckContext, options: RuleCheckOptions): RuleMessage[] {
  const filter = options.pageIds === undefined ? null : new Set(options.pageIds);
  const messages: RuleMessage[] = [];
  const allFacts = createTargetFacts(ctx);
  let electricalFacts: typeof allFacts | undefined;
  for (const code of RuleCodes) {
    const definition = RuleDefinitions[code];
    if (!(options.enabled?.[code] ?? definition.enabledByDefault)) continue;
    const option = options.severity?.[code];
    // Nur eine vom Standard abweichende Schwere übersteuert die befundspezifische (ADR 0022 Nachtrag).
    const forced = option === definition.defaultSeverity ? undefined : option;
    // M11 (ADR 0066): Nur die Regeln aus `RulesOnEveryPage` sehen alle Fachrichtungen.
    const scope = onEveryPage.has(code) ? ctx : ctx.electrical();
    const targetFacts = scope === ctx ? allFacts : (electricalFacts ??= createTargetFacts(scope));
    for (const f of RuleCheckFunctions[code](scope)) {
      if (f.targets.length === 0) continue;
      if (filter !== null && f.pageIds !== undefined && !f.pageIds.some((p) => filter.has(p)))
        continue;
      const severity = forced ?? f.severity ?? definition.defaultSeverity;
      messages.push({
        code,
        severity,
        messageKey: f.messageKey ?? ruleMessageKey(code),
        params: withFingerprint(f.params, severity, [
          ...targetFacts(code, f.targets),
          ...(f.facts ?? []),
        ]),
        targets: f.targets,
        key: f.key ?? ruleMessageKeyOf(code, f.targets),
      });
    }
  }
  return messages;
}
