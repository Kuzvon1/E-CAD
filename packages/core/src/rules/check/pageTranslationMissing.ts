import type { EntityId } from '../../contracts/document';
import type { RuleTarget } from '../../contracts/ruleCheck';
import { listTextUsages, type TextUsage } from '../../translation/fields';
import { findText, indexTranslations } from '../../translation/lookup';
import { type CheckContext, devicePageIds, type Finding, objectTarget } from './context';

/** Länge des im Meldungstext gezeigten Ausschnitts. */
const excerptLength = 80;

interface Location {
  readonly target: RuleTarget;
  /** Betroffene Seiten; fehlt = projektweit. */
  readonly pageIds?: readonly EntityId[];
}

const project: Location = { target: { type: 'project' } };

function deviceLocation(ctx: CheckContext, deviceId: EntityId): Location {
  const pageIds = devicePageIds(ctx, deviceId);
  return {
    target: { type: 'device', deviceId },
    ...(pageIds.length === 0 ? {} : { pageIds }),
  };
}

function onObject(ctx: CheckContext, objectId: EntityId): Location | undefined {
  const o = ctx.state.pageObjects.get(objectId);
  return o === undefined ? undefined : { target: objectTarget(o), pageIds: [o.pageId] };
}

/** Sprungziel einer Fundstelle; Verwaltungsdaten ohne eigenes Ziel melden auf das Projekt. */
function locate(ctx: CheckContext, usage: TextUsage): Location {
  const { state } = ctx;
  const id = usage.id;
  switch (usage.kind) {
    case 'page':
      // Eingefrorene Seitentitel einer Revision können auf eine gelöschte Seite zeigen.
      return state.pages.has(id)
        ? { target: { type: 'page', pageId: id }, pageIds: [id] }
        : project;
    case 'device':
      return deviceLocation(ctx, id);
    case 'graphicText':
      return onObject(ctx, id) ?? project;
    case 'potential':
      return { target: { type: 'potential', potentialId: id } };
    case 'article':
      return { target: { type: 'article', articleId: id } };
    case 'terminal':
    case 'groupMarker': {
      const shown = state.getStripEntryUsage(id)[0];
      const direct = shown === undefined ? undefined : onObject(ctx, shown.objectId);
      if (direct !== undefined) return direct;
      const entry = state.stripEntries.get(id);
      const strip = entry === undefined ? undefined : state.terminalStrips.get(entry.stripId);
      return strip === undefined ? project : deviceLocation(ctx, strip.deviceId);
    }
    case 'plcChannel': {
      const channel = state.plcChannels.get(id);
      const module = channel === undefined ? undefined : state.plcModules.get(channel.moduleId);
      return module === undefined ? project : deviceLocation(ctx, module.deviceId);
    }
    default:
      return project;
  }
}

/**
 * `page.translationMissing` (M10, ADR 0063): Text ohne Übersetzung in eine Zielsprache des Projekts. Ein Befund
 * je verschiedenem Quelltext mit allen fehlenden Sprachen; Ziel ist die erste Fundstelle (Seiten vor anderen
 * Objekten in Seitenreihenfolge). Name und Beschreibung des Projekts liegen außerhalb der Prüfeingabe und
 * werden nicht geprüft.
 */
export function checkPageTranslationMissing(ctx: CheckContext): Finding[] {
  const { targets } = ctx.state.settings.languages;
  if (targets.length === 0) return [];
  const index = indexTranslations(ctx.state.translations.values());
  const bySource = new Map<string, { languages: Set<string>; usages: TextUsage[] }>();
  for (const usage of listTextUsages(ctx.state)) {
    const missing = targets.filter(
      (language) =>
        usage.translatedIn?.some((l) => l === language) !== true &&
        findText(index, usage.kind, usage.source, language) === undefined,
    );
    if (missing.length === 0) continue;
    let group = bySource.get(usage.source);
    if (group === undefined) {
      bySource.set(usage.source, (group = { languages: new Set(), usages: [] }));
    }
    for (const language of missing) group.languages.add(language);
    group.usages.push(usage);
  }

  const out: Finding[] = [];
  for (const [source, group] of bySource) {
    const locations = group.usages.map((u) => locate(ctx, u));
    const rank = (l: Location): number =>
      Math.min(Infinity, ...(l.pageIds ?? []).map((p) => ctx.pageIndex(p)));
    const first = locations.reduce((best, l) => (rank(l) < rank(best) ? l : best));
    const projectWide = locations.some((l) => l.pageIds === undefined);
    const chars = Array.from(source.replace(/\s+/g, ' ').trim());
    out.push({
      params: {
        code: targets.filter((t) => group.languages.has(t)).join(', '),
        description:
          chars.length > excerptLength
            ? `${chars.slice(0, excerptLength).join('')}…`
            : chars.join(''),
      },
      targets: [first.target],
      key: `page.translationMissing|${source}`,
      ...(projectWide ? {} : { pageIds: [...new Set(locations.flatMap((l) => l.pageIds ?? []))] }),
    });
  }
  return out;
}
