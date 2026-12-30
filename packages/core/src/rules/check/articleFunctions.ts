import type {
  DeviceFunctionOccupancy,
  DrawnPoleResult,
  DrawnPoleStatus,
  StockPole,
} from '../../contracts/deviceFunctions';
import type { EntityId } from '../../contracts/document';
import type { RuleTarget } from '../../contracts/ruleCheck';
import { matchLevel } from '../../deviceFunctions/match';
import { computeAllOccupancies, freeNamesForUnknown } from '../../deviceFunctions/occupancy';
import {
  createDeviceFunctionLookup,
  effectiveDeviceAssignments,
} from '../../deviceFunctions/stock';
import { type CheckContext, type Finding, devicePageIds, objectTarget } from './context';

/**
 * Regeln zu Funktionen am Artikel (`ArticleFunctionRuleCodes`, ADR 0091). Grundlage ist die Belegung aus ADR 0086: Jeder
 * gezeichnete Pol hat genau einen Status, deshalb gibt es je Kontakt höchstens eine der ersten drei Meldungen. Bei
 * unvollständigem Vorrat vergibt die Belegung weder `exceeded` noch `nameUnknown`. Platzhalter der Texte:
 * - `article.contactsExceeded`: `device`, `connection`
 * - `article.connectionNameUnknown`: `device`, `connection`, `name` (nächster freier passender Kontakt)
 * - `article.contactKindMismatch`: `device`, `connection`
 * - `article.duplicateConnectionName`: `device`, `connection`, `count`
 * - `article.withoutFunctions`: `name` (Hersteller Bestellnummer)
 */

/** Eine Rechnung je Prüflauf für alle Regeln. */
const cache = new WeakMap<CheckContext, ReadonlyMap<EntityId, DeviceFunctionOccupancy>>();

function occupancies(ctx: CheckContext): ReadonlyMap<EntityId, DeviceFunctionOccupancy> {
  let all = cache.get(ctx);
  if (all === undefined) {
    all = computeAllOccupancies(ctx.state);
    cache.set(ctx, all);
  }
  return all;
}

/** Befund an einem gezeichneten Kontakt; Sprungziel ist sein erster Anschluss. */
function contactFinding(
  ctx: CheckContext,
  deviceId: EntityId,
  { drawn }: DrawnPoleResult,
  extra: { readonly name?: string; readonly facts?: readonly string[] } = {},
): Finding | null {
  const device = ctx.state.devices.get(deviceId);
  const o = ctx.state.pageObjects.get(drawn.objectId);
  if (device === undefined || o?.kind !== 'symbol') return null;
  return {
    params: {
      device: ctx.deviceDesignation(device),
      connection: drawn.connectionIds.map((id) => ctx.connectionName(o, id)).join('/'),
      ...(extra.name === undefined ? {} : { name: extra.name }),
    },
    targets: drawn.connectionIds.map((connectionId) => {
      const point = ctx.pinPosition(o, connectionId);
      return objectTarget(o, { connectionId, ...(point === undefined ? {} : { point }) });
    }),
    pageIds: [o.pageId],
    ...(extra.facts === undefined ? {} : { facts: extra.facts }),
  };
}

function contactFindings(
  ctx: CheckContext,
  status: DrawnPoleStatus,
  extraOf: (
    occupancy: DeviceFunctionOccupancy,
    result: DrawnPoleResult,
  ) => { readonly name?: string; readonly facts?: readonly string[] } | null,
): Finding[] {
  const out: Finding[] = [];
  for (const [deviceId, occupancy] of occupancies(ctx)) {
    for (const result of occupancy.drawn) {
      if (result.status !== status) continue;
      const extra = extraOf(occupancy, result);
      const finding = extra === null ? null : contactFinding(ctx, deviceId, result, extra);
      if (finding !== null) out.push(finding);
    }
  }
  return out;
}

/** Mehr Kontakte gezeichnet, als die zugeordneten Artikel haben. */
export function checkArticleContactsExceeded(ctx: CheckContext): Finding[] {
  return contactFindings(ctx, 'exceeded', () => ({}));
}

/** Name gibt es an den Artikeln nicht, ein passender Kontakt ist aber frei. */
export function checkArticleConnectionNameUnknown(ctx: CheckContext): Finding[] {
  const known = new Map<DeviceFunctionOccupancy, ReturnType<typeof freeNamesForUnknown>>();
  return contactFindings(ctx, 'nameUnknown', (occupancy, result) => {
    let names = known.get(occupancy);
    if (names === undefined) {
      names = freeNamesForUnknown(occupancy);
      known.set(occupancy, names);
    }
    return { name: (names.get(result) ?? []).join('/') };
  });
}

/** Die Art passt, also stehen die Namen an vertauschten Anschlüssen (Wechsler 11/14/12, Netzteil mit `+` am Eingang). */
const isSwapped = (drawn: DrawnPoleResult['drawn'], stock: StockPole): boolean =>
  (drawn.contactKind === null || drawn.contactKind === 'CO') && matchLevel(drawn, stock) !== null;

/**
 * Sagt der Artikel zur Kontaktart wirklich etwas anderes als die Zeichnung? Ohne Kontakt auf beiden Seiten (Spule eines
 * Zeitrelais, am Artikel allgemein „Spule“) ist es keine Frage der Kontaktart. Dieselbe Funktionsart, bei der nur eine
 * Seite die Kontaktart nennt (Schutzschalter ohne Angabe), ist eine Lücke in den Daten und kein Widerspruch.
 */
function contradicts(drawn: DrawnPoleResult['drawn'], stock: StockPole): boolean {
  if (isSwapped(drawn, stock)) return true;
  if (drawn.contactKind !== null && stock.contactKind !== null) return true;
  return drawn.contactKind !== stock.contactKind && drawn.kind !== stock.kind;
}

/**
 * Kontakt mit diesem Namen hat am Artikel eine andere Kontaktart, einen anderen Stromkreis oder eine andere Bauart, oder
 * seine Anschlüsse sind vertauscht.
 */
export function checkArticleContactKindMismatch(ctx: CheckContext): Finding[] {
  return contactFindings(ctx, 'kindMismatch', ({ stock }, { drawn, stockKey }) => {
    const pole = stock.poles.find((p) => p.key === stockKey);
    if (pole === undefined || !contradicts(drawn, pole)) return null;
    // Eine Ausnahme gilt für genau diese Abweichung (ADR 0058).
    const facts = [drawn, pole].map((p) =>
      [p.kind, p.contactKind, p.circuit, p.contactClass].join(),
    );
    return { facts: isSwapped(drawn, pole) ? [...facts, drawn.names.join('/')] : facts };
  });
}

/**
 * Zwei Funktionen des Betriebsmittels tragen denselben Namen. Namen, die an denselben Polen doppelt sind, stehen in einer
 * Meldung (`13/14`). Sprungziel ist der Artikel.
 */
export function checkArticleDuplicateConnectionName(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const [deviceId, { stock }] of occupancies(ctx)) {
    const device = ctx.state.devices.get(deviceId);
    if (device === undefined || stock.duplicateNames.length === 0) continue;
    const duplicate = new Set(stock.duplicateNames);
    const byName = new Map<string, StockPole[]>();
    for (const pole of stock.poles) {
      for (const name of pole.names) {
        if (!duplicate.has(name)) continue;
        const list = byName.get(name);
        if (list === undefined) byName.set(name, [pole]);
        else list.push(pole);
      }
    }
    const groups = new Map<string, { names: string[]; poles: readonly StockPole[] }>();
    for (const [name, poles] of byName) {
      const key = poles.map((p) => p.key).join('|');
      const group = groups.get(key);
      if (group === undefined) groups.set(key, { names: [name], poles });
      else group.names.push(name);
    }
    const pageIds = devicePageIds(ctx, deviceId);
    for (const { names, poles } of groups.values()) {
      const connection = names.join('/');
      const articles = [...new Set(poles.map((p) => p.articleId))];
      out.push({
        params: {
          device: ctx.deviceDesignation(device),
          connection,
          count: new Set(poles.map((p) => p.functionKey)).size,
        },
        targets: [
          ...articles.map((articleId): RuleTarget => ({ type: 'article', articleId })),
          { type: 'device', deviceId },
        ],
        // Artikel und Gerät allein unterscheiden zwei doppelte Kontakte nicht.
        key: `article.duplicateConnectionName|${deviceId}|${connection}`,
        ...(pageIds.length === 0 ? {} : { pageIds }),
      });
    }
  }
  return out;
}

/** Zugeordneter Artikel ohne Angabe zu Funktionen, je Artikel einmal. Leisten, Kabel und SPS haben eigene Modelle. */
export function checkArticleWithoutFunctions(ctx: CheckContext): Finding[] {
  const lookup = createDeviceFunctionLookup(ctx.state);
  const devicesOf = new Map<EntityId, EntityId[]>();
  for (const deviceId of ctx.state.devices.keys()) {
    if (lookup.hasOwnModel(deviceId)) continue;
    for (const a of effectiveDeviceAssignments(lookup, deviceId)) {
      const article = lookup.article(a.articleId);
      if (article === undefined || article.functions !== undefined) continue;
      const list = devicesOf.get(article.id);
      if (list === undefined) devicesOf.set(article.id, [deviceId]);
      else list.push(deviceId);
    }
  }
  const out: Finding[] = [];
  for (const [articleId, deviceIds] of devicesOf) {
    const article = lookup.article(articleId);
    if (article === undefined) continue;
    const pageIds = [...new Set(deviceIds.flatMap((id) => devicePageIds(ctx, id)))];
    out.push({
      params: { name: `${article.manufacturer} ${article.orderNumber}` },
      targets: [{ type: 'article', articleId }],
      ...(pageIds.length === 0 ? {} : { pageIds }),
    });
  }
  return out;
}
