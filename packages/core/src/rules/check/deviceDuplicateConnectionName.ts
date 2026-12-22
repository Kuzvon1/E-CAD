import type { RuleTarget } from '../../contracts/ruleCheck';
import { type CheckContext, type Finding, devicePageIds, objectTarget } from './context';

/**
 * `device.duplicateConnectionName`: Dieselbe Anschlussbezeichnung kommt an einem Betriebsmittel
 * mehrfach vor (über alle Darstellungen, z. B. zwei Hilfskontakte `13/14`). IEC 81346/61666:
 * Anschlussbezeichnungen sind je Betriebsmittel eindeutig. Leere Bezeichnungen zählen nicht.
 * Eine Meldung je (Betriebsmittel, Bezeichnung), Ziele: alle Vorkommen.
 *
 * M5 (ADR 0028): Anschlüsse mit Leistenzuordnung (`stripAssignments`) zählen nicht. Bei einer Leiste
 * bezeichnet die Klemme bzw. der Pin den Anschlusspunkt (`-X1:1`), nicht die Symbolbezeichnung; alle
 * Klemmensymbole einer Leiste tragen dieselben Symbolbezeichnungen (`1`/`2`), mehrere Darstellungen
 * derselben Klemme und Stift/Buchse desselben Pins sind gewollt. Eindeutige Klemmennamen je Leiste
 * erzwingt das Modell.
 *
 * M7 (ADR 0039): Derselbe Kanalanschluss an mehreren Darstellungen (Übersicht und Stromlaufplan) ist ein
 * Anschluss und zählt einmal.
 */
export function checkDeviceDuplicateConnectionName(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const d of ctx.state.devices.values()) {
    const ids = ctx.state.getDeviceObjectIds(d.id);
    if (ids.length === 0) continue;
    const byName = new Map<string, RuleTarget[]>();
    const channelTerminals = new Set<string>();
    for (const id of ids) {
      const o = ctx.state.pageObjects.get(id);
      if (o?.kind !== 'symbol') continue;
      const def = ctx.state.projectSymbols.get(o.symbolId)?.definition;
      for (const c of def?.connections ?? []) {
        if (o.stripAssignments?.[c.id] !== undefined) continue;
        const name = o.connectionNames[c.id] ?? c.defaultName;
        if (name === '') continue;
        const channel = o.channelAssignments?.[c.id];
        if (channel !== undefined) {
          const terminal = JSON.stringify([channel.channelId, channel.terminal, name]);
          if (channelTerminals.has(terminal)) continue;
          channelTerminals.add(terminal);
        }
        const point = ctx.pinPosition(o, c.id);
        const t = objectTarget(o, {
          connectionId: c.id,
          ...(point === undefined ? {} : { point }),
        });
        const list = byName.get(name);
        if (list === undefined) byName.set(name, [t]);
        else list.push(t);
      }
    }
    const names = [...byName.keys()].sort((a, b) => ctx.naturalCompare(a, b));
    for (const name of names) {
      const targets = byName.get(name) ?? [];
      if (targets.length < 2) continue;
      out.push({
        params: { device: ctx.deviceDesignation(d), connection: name, count: targets.length },
        targets,
        pageIds: devicePageIds(ctx, d.id),
      });
    }
  }
  return out;
}
