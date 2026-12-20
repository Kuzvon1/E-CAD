import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `connection.open`: Symbolanschluss ohne Leitung und ohne Brücke (offen laut Verbindungsmodell).
 * Ein Anschluss, der über eine Brücke im Symbol (z. B. Klemme) in einem Netz liegt, gilt nicht als
 * offen. Quelle: IEC 61082 (Dokumentation soll Verbindungen eindeutig zeigen) – als Warnung, weil
 * unbenutzte Hilfskontakte fachlich zulässig sind.
 */
export function checkConnectionOpen(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const pin of ctx.connectivity.unconnectedPins) {
    const o = ctx.state.pageObjects.get(pin.objectId);
    if (o?.kind !== 'symbol' || !ctx.isCheckedPage(o.pageId)) continue;
    const point = ctx.pinPosition(o, pin.connectionId);
    out.push({
      params: {
        device: ctx.instanceDesignation(o),
        connection: ctx.connectionName(o, pin.connectionId),
      },
      targets: [
        objectTarget(o, {
          connectionId: pin.connectionId,
          ...(point === undefined ? {} : { point }),
        }),
      ],
      pageIds: [o.pageId],
    });
  }
  return out;
}
