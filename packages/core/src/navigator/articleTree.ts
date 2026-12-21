import type { ArticleUnit, ArticleUsageOrigin } from '../contracts/articles';
import type { DocumentState } from '../contracts/commands';
import type { DeviceDesignationFormatter } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import { resolveArticleUsages } from '../articles/resolve';
import { naturalCompareDesignation } from '../rules/deviceDesignation';

/**
 * Navigator-Gruppe „Artikel“ (M6 T6): Projektartikel → Verwendungen (abgeleitete Sicht, rein). Zeigt je
 * Artikel die Summe und, wo er steckt (Betriebsmittel, Klemme/Pin/Zubehör, Brücke), mit Herkunft.
 */

export interface ArticleTreeUsage {
  readonly assignmentId: EntityId;
  readonly origin: ArticleUsageOrigin;
  /** Betriebsmittel, dem die Verwendung zugerechnet wird (Leiste, Kabel oder Gerät). */
  readonly deviceId: EntityId;
  /** Kennzeichen dieses Betriebsmittels. */
  readonly label: string;
  /** Klemme/Pin/Zubehör bzw. Brücke, sonst `null`; Name der Klemme/des Pins, sonst ''. */
  readonly stripEntryId: EntityId | null;
  readonly bridgeId: EntityId | null;
  readonly entryName: string;
  /** Ausgerechnete Menge (1/1000). */
  readonly quantity: number;
}

export interface ArticleTreeNode {
  readonly articleId: EntityId;
  readonly manufacturer: string;
  readonly orderNumber: string;
  readonly description: string;
  readonly unit: ArticleUnit;
  /** Summe aller Verwendungen (1/1000). */
  readonly totalQuantity: number;
  /** Kein Betriebsmittel, keine Klemme, keine Brücke verwendet den Artikel. */
  readonly unused: boolean;
  /** Nach Kennzeichen (natürlich), dann Klemme, dann ID. */
  readonly usages: readonly ArticleTreeUsage[];
}

export interface ArticleTreeOptions {
  /** Filter auf Hersteller, Bestellnummer, Bezeichnung (Groß-/Kleinschreibung egal), '' = alles. */
  readonly filter: string;
  readonly formatDesignation: DeviceDesignationFormatter;
  /** Variante; fehlt = aktive Projektvariante. */
  readonly variant?: string | undefined;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function buildArticleTree(
  state: DocumentState,
  options: ArticleTreeOptions,
): readonly ArticleTreeNode[] {
  const filter = options.filter.trim().toLowerCase();
  const model = resolveArticleUsages(state, { variant: options.variant });
  const labels = new Map<EntityId, string>();
  const labelOf = (deviceId: EntityId): string => {
    let l = labels.get(deviceId);
    if (l === undefined) {
      const d = state.devices.get(deviceId);
      l = d === undefined ? '' : options.formatDesignation(d, { mode: 'full' });
      labels.set(deviceId, l);
    }
    return l;
  };
  const byArticle = new Map<EntityId, ArticleTreeUsage[]>();
  for (const u of model.usages) {
    const entry = u.stripEntryId === null ? undefined : state.stripEntries.get(u.stripEntryId);
    const list = byArticle.get(u.articleId) ?? [];
    list.push({
      assignmentId: u.assignmentId,
      origin: u.origin,
      deviceId: u.deviceId,
      label: labelOf(u.deviceId),
      stripEntryId: u.stripEntryId,
      bridgeId: u.bridgeId,
      entryName: entry !== undefined && entry.kind !== 'accessory' ? entry.name : '',
      quantity: u.quantity,
    });
    byArticle.set(u.articleId, list);
  }
  const out: ArticleTreeNode[] = [];
  for (const a of state.articles.values()) {
    if (
      filter !== '' &&
      !`${a.manufacturer} ${a.orderNumber} ${a.description}`.toLowerCase().includes(filter)
    ) {
      continue;
    }
    const usages = (byArticle.get(a.id) ?? []).sort(
      (x, y) =>
        naturalCompareDesignation(x.label, y.label) ||
        naturalCompareDesignation(x.entryName, y.entryName) ||
        cmp(x.deviceId, y.deviceId) ||
        cmp(x.stripEntryId ?? '', y.stripEntryId ?? '') ||
        cmp(x.bridgeId ?? '', y.bridgeId ?? '') ||
        cmp(x.assignmentId, y.assignmentId),
    );
    out.push({
      articleId: a.id,
      manufacturer: a.manufacturer,
      orderNumber: a.orderNumber,
      description: a.description,
      unit: a.unit,
      totalQuantity: usages.reduce((sum, u) => sum + u.quantity, 0),
      unused: state.getArticleAssignmentIds(a.id).length === 0 && usages.length === 0,
      usages,
    });
  }
  return out.sort(
    (x, y) =>
      naturalCompareDesignation(x.manufacturer, y.manufacturer) ||
      naturalCompareDesignation(x.orderNumber, y.orderNumber) ||
      cmp(x.articleId, y.articleId),
  );
}
