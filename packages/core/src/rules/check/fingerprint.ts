import type { Net } from '../../contracts/connectivity';
import type { EntityId } from '../../contracts/document';
import type { ErrorParams } from '../../contracts/errors';
import type { RuleCode, RuleSeverity, RuleTarget } from '../../contracts/ruleCheck';
import type { CheckContext } from './context';

/**
 * Fingerabdruck eines Befunds für Ausnahmen (ADR 0058): Er steht in den Meldungsparametern, wird also mit
 * `RuleException.params` gespeichert und verglichen. Enthalten sind die Schwere und eine Prüfsumme über alles,
 * was den Befund bei gleichem Schlüssel und Text gefährlicher machen kann: Potenziale der beteiligten Netze
 * (Art, Spannung, Name), Funktion der Symbole, Farbe, Querschnitt und Aderrolle der Leitungen. Ändert sich davon
 * etwas, wird die Ausnahme neu abgefragt.
 */
export const ExceptionParamKeys = {
  severity: 'exceptionSeverity',
  facts: 'exceptionFacts',
} as const;

/** Regeln über den Stromlauf. Stück-, Aufbau- und Seitenregeln hängen nicht an Potenzialen. */
const electrical =
  /^(connection|wire|junction|net|continuation|potential|wireNumber|cable|plc)\.|^norm\.(protective|greenYellow|neutral|mixed)|^device\.(coilWithoutContacts|motorWithoutOverload|duplicateConnectionName)$/;

/** Zwei FNV-1a-Durchläufe, zusammen 64 Bit in Hex. Kein Schutz gegen Angreifer, nur ein kurzer Vergleichswert. */
export function factsHash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

export type TargetFacts = (code: RuleCode, targets: readonly RuleTarget[]) => readonly string[];

export function createTargetFacts(ctx: CheckContext): TargetFacts {
  const { state, connectivity } = ctx;
  const nets = new Map<number, string>();
  const potential = (id: EntityId): string => {
    const p = state.potentials.get(id);
    return p === undefined ? id : JSON.stringify([p.name, p.type, p.voltage]);
  };
  const netFacts = (net: Net | undefined): string => {
    if (net === undefined) return '';
    let text = nets.get(net.index);
    if (text === undefined) {
      const list = (ids: readonly EntityId[]): string => ids.map(potential).sort().join();
      text = `${list(net.potentialIds)}/${list(net.propagatedPotentialIds)}`;
      nets.set(net.index, text);
    }
    return text;
  };

  const objectFacts = (objectId: EntityId, connectionId: string | undefined): string => {
    const o = state.pageObjects.get(objectId);
    if (o === undefined) return '';
    if (o.kind === 'symbol') {
      const def = state.projectSymbols.get(o.symbolId)?.definition;
      const pins =
        connectionId === undefined ? (def?.connections ?? []).map((c) => c.id) : [connectionId];
      return [
        def?.functionKind ?? '',
        ...pins.map((id) => netFacts(connectivity.netOfPin(o.id, id))),
      ].join(';');
    }
    const net = netFacts(connectivity.netOfObject(o.id));
    if (o.kind !== 'wire') return net;
    const core = o.cableCoreId === undefined ? undefined : state.cableCores.get(o.cableCoreId);
    return JSON.stringify([
      net,
      o.attributes.color,
      o.attributes.crossSection,
      core?.role,
      core?.color,
      core?.crossSection,
    ]);
  };

  return (code, targets) => {
    if (!electrical.test(code)) return [];
    const out: string[] = [];
    for (const t of targets) {
      if (t.type === 'object') out.push(objectFacts(t.objectId, t.connectionId));
      else if (t.type === 'potential') out.push(potential(t.potentialId));
      else if (t.type === 'device') {
        for (const id of state.getDeviceObjectIds(t.deviceId)) {
          out.push(objectFacts(id, undefined));
        }
      }
    }
    return out.sort();
  };
}

/** Meldungsparameter mit Fingerabdruck. */
export function withFingerprint(
  params: ErrorParams,
  severity: RuleSeverity,
  facts: readonly (string | number)[],
): ErrorParams {
  return {
    ...params,
    [ExceptionParamKeys.severity]: severity,
    ...(facts.length === 0 ? {} : { [ExceptionParamKeys.facts]: factsHash(JSON.stringify(facts)) }),
  };
}
