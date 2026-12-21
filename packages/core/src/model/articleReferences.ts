import { ArticleLimits } from '../contracts/articles';
import type { Article, ArticleAssignment, ArticleOwnerRef } from '../contracts/articles';
import type { Cable, CableType } from '../contracts/cables';
import type { EntityChange, EntityKind, EntityTypeMap } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import { ReportDefinitionLimits, ReportTemplateLimits } from '../contracts/reportTemplates';
import type { ReportDefinition, ReportTemplate } from '../contracts/reportTemplates';
import type { StripEntry, TerminalBridge, TerminalType } from '../contracts/terminals';
import type { TitleBlockTemplate } from '../contracts/titleBlock';
import { articleKeyString } from '../articles/validateArticle';
import { ownerKey, type ArticleIndex, type ArticleMaps } from './articleIndex';
import { ValidationFailure } from './primitives';

/**
 * Referenzen und Invarianten der Artikel-/Berichtsentitäten (ADR 0034–0036, 0038), beim Schreiben (Ende
 * eines ChangeSets, nur betroffene Entitäten) UND beim Laden (alles). Beide Wege prüfen über dieselben
 * Funktionen gegen eine Sicht `ArticleView` auf den (End-)Zustand.
 */

export interface ArticleView {
  device(id: EntityId): Device | undefined;
  stripEntry(id: EntityId): StripEntry | undefined;
  bridge(id: EntityId): TerminalBridge | undefined;
  terminalType(id: EntityId): TerminalType | undefined;
  cableType(id: EntityId): CableType | undefined;
  titleBlockTemplate(id: EntityId): TitleBlockTemplate | undefined;
  article(id: EntityId): Article | undefined;
  template(id: EntityId): ReportTemplate | undefined;
  /** Kabel eines Devices (höchstens eines; das prüft M5). */
  cableOfDevice(deviceId: EntityId): Cable | undefined;
  assignmentsOfOwner(owner: ArticleOwnerRef): readonly ArticleAssignment[];
  assignmentsOfArticle(articleId: EntityId): readonly ArticleAssignment[];
  articlesWithKey(keyString: string): readonly Article[];
  templatesWithName(name: string): readonly ReportTemplate[];
  definitions(): readonly ReportDefinition[];
}

function fail(reason: string, field: string): never {
  throw new ValidationFailure(reason, field);
}

function ownerExists(owner: ArticleOwnerRef, view: ArticleView): boolean {
  switch (owner.kind) {
    case 'device':
      return view.device(owner.id) !== undefined;
    case 'stripEntry':
      return view.stripEntry(owner.id) !== undefined;
    case 'terminalBridge':
      return view.bridge(owner.id) !== undefined;
    case 'terminalType':
      return view.terminalType(owner.id) !== undefined;
    case 'cableType':
      return view.cableType(owner.id) !== undefined;
  }
}

// --- Artikel ------------------------------------------------------------------------------------

/** Schlüssel (Hersteller, Bestellnummer) eindeutig. */
export function checkArticleKeyUnique(article: Article, view: ArticleView): void {
  if (view.articlesWithKey(articleKeyString(article)).length > 1) {
    fail('duplicateArticleKey', 'article.orderNumber');
  }
}

/** Gelöschter Artikel: keine Zuordnung verweist darauf. */
export function checkArticleUsage(articleId: EntityId, view: ArticleView): void {
  if (view.article(articleId) === undefined && view.assignmentsOfArticle(articleId).length > 0) {
    fail('inUse', 'article');
  }
}

// --- Zuordnung ----------------------------------------------------------------------------------

/** Zuordnung: Artikel und Besitzer existieren und passen; `perCableLength` nur Kabel/Meterware. */
export function checkAssignmentReferences(a: ArticleAssignment, view: ArticleView): void {
  const article = view.article(a.articleId);
  if (article === undefined) fail('unknownReference', 'articleAssignment.articleId');
  if (!ownerExists(a.owner, view)) fail('unknownReference', 'articleAssignment.owner');
  if (a.quantityMode === 'perCableLength') {
    if (a.owner.kind === 'device' && view.cableOfDevice(a.owner.id) === undefined) {
      fail('quantityModeNotAllowed', 'articleAssignment.quantityMode');
    }
    if (article.unit !== 'meter') fail('quantityModeNotAllowed', 'articleAssignment.quantityMode');
  }
}

/** Höchstens `maxAssignmentsPerOwner` Zuordnungen je Besitzer. */
export function checkOwnerAssignmentCount(owner: ArticleOwnerRef, view: ArticleView): void {
  if (view.assignmentsOfOwner(owner).length > ArticleLimits.maxAssignmentsPerOwner) {
    fail('tooMany', 'articleAssignment');
  }
}

/** Gelöschter Besitzer: keine Zuordnung hängt mehr an ihm (Kaskade im selben ChangeSet). */
export function checkOwnerUsage(owner: ArticleOwnerRef, view: ArticleView): void {
  if (!ownerExists(owner, view) && view.assignmentsOfOwner(owner).length > 0) {
    fail('inUse', `articleAssignment.owner.${owner.kind}`);
  }
}

// --- Vorlage und Definition ---------------------------------------------------------------------

export function checkTemplateNameUnique(t: ReportTemplate, view: ArticleView): void {
  if (view.templatesWithName(t.name).length > 1) fail('duplicateName', 'reportTemplate.name');
}

/** Definition: Vorlage existiert und hat dieselbe Art; Rahmenvorlage existiert. */
export function checkDefinitionReferences(d: ReportDefinition, view: ArticleView): void {
  if (d.templateId !== null) {
    const t = view.template(d.templateId);
    if (t === undefined) fail('unknownReference', 'reportDefinition.templateId');
    if (t.reportKind !== d.reportKind) fail('templateKindMismatch', 'reportDefinition.templateId');
  }
  if (d.frameTemplateId !== null && view.titleBlockTemplate(d.frameTemplateId) === undefined) {
    fail('unknownReference', 'reportDefinition.frameTemplateId');
  }
}

/** Gelöschte Vorlage: keine Definition verweist darauf (Kaskade `templateId = null`). */
export function checkTemplateUsage(templateId: EntityId, view: ArticleView): void {
  if (view.template(templateId) !== undefined) return;
  if (view.definitions().some((d) => d.templateId === templateId)) {
    fail('inUse', 'reportTemplate');
  }
}

/** Gelöschte Rahmenvorlage: keine Definition verweist darauf (Kaskade `frameTemplateId = null`). */
export function checkFrameTemplateUsage(templateId: EntityId, view: ArticleView): void {
  if (view.titleBlockTemplate(templateId) !== undefined) return;
  if (view.definitions().some((d) => d.frameTemplateId === templateId)) {
    fail('inUse', 'titleBlockTemplate');
  }
}

// --- Sichten ------------------------------------------------------------------------------------

function pick<T>(ids: readonly EntityId[] | undefined, get: (id: EntityId) => T | undefined): T[] {
  const out: T[] = [];
  for (const id of ids ?? []) {
    const v = get(id);
    if (v !== undefined) out.push(v);
  }
  return out;
}

/** Entitäten, aus denen eine vollständige Sicht entsteht (Laden). */
export interface ArticleParts extends ArticleMaps {
  readonly devices: ReadonlyMap<EntityId, Device>;
  readonly stripEntries: ReadonlyMap<EntityId, StripEntry>;
  readonly terminalBridges: ReadonlyMap<EntityId, TerminalBridge>;
  readonly terminalTypes: ReadonlyMap<EntityId, TerminalType>;
  readonly cableTypes: ReadonlyMap<EntityId, CableType>;
  readonly cables: ReadonlyMap<EntityId, Cable>;
  readonly titleBlockTemplates: ReadonlyMap<EntityId, TitleBlockTemplate>;
}

/** Sicht auf einen vollständigen Zustand (Laden). */
export function createArticlePartsView(parts: ArticleParts, index: ArticleIndex): ArticleView {
  const cableByDevice = new Map<EntityId, Cable>();
  for (const c of parts.cables.values()) cableByDevice.set(c.deviceId, c);
  const keyIndex = new Map<string, Article[]>();
  for (const a of parts.articles.values()) {
    const k = articleKeyString(a);
    const list = keyIndex.get(k) ?? [];
    list.push(a);
    keyIndex.set(k, list);
  }
  const nameIndex = new Map<string, ReportTemplate[]>();
  for (const t of parts.reportTemplates.values()) {
    const list = nameIndex.get(t.name) ?? [];
    list.push(t);
    nameIndex.set(t.name, list);
  }
  return {
    device: (id) => parts.devices.get(id),
    stripEntry: (id) => parts.stripEntries.get(id),
    bridge: (id) => parts.terminalBridges.get(id),
    terminalType: (id) => parts.terminalTypes.get(id),
    cableType: (id) => parts.cableTypes.get(id),
    titleBlockTemplate: (id) => parts.titleBlockTemplates.get(id),
    article: (id) => parts.articles.get(id),
    template: (id) => parts.reportTemplates.get(id),
    cableOfDevice: (id) => cableByDevice.get(id),
    assignmentsOfOwner: (owner) =>
      pick(index.assignmentsByOwner.get(ownerKey(owner)), (a) => parts.articleAssignments.get(a)),
    assignmentsOfArticle: (id) =>
      pick(index.assignmentsByArticle.get(id), (a) => parts.articleAssignments.get(a)),
    articlesWithKey: (k) => keyIndex.get(k) ?? [],
    templatesWithName: (n) => nameIndex.get(n) ?? [],
    definitions: () => [...parts.reportDefinitions.values()],
  };
}

/** Vollständige Prüfung beim Laden (alle Artikel, Zuordnungen, Vorlagen, Definitionen). */
export function checkAllArticles(parts: ArticleParts, index: ArticleIndex): void {
  if (parts.articles.size > ArticleLimits.maxArticlesPerProject) fail('tooMany', 'articles');
  if (parts.articleAssignments.size > ArticleLimits.maxAssignmentsPerProject) {
    fail('tooMany', 'articleAssignments');
  }
  if (parts.reportTemplates.size > ReportTemplateLimits.maxTemplates) {
    fail('tooMany', 'reportTemplates');
  }
  if (parts.reportDefinitions.size > ReportDefinitionLimits.maxDefinitions) {
    fail('tooMany', 'reportDefinitions');
  }
  if (index.articleByKey.size !== parts.articles.size) fail('duplicateArticleKey', 'article');
  if (index.templateByName.size !== parts.reportTemplates.size) {
    fail('duplicateName', 'reportTemplate.name');
  }
  const view = createArticlePartsView(parts, index);
  for (const a of parts.articleAssignments.values()) checkAssignmentReferences(a, view);
  for (const list of index.assignmentsByOwner.values()) {
    if (list.length > ArticleLimits.maxAssignmentsPerOwner) fail('tooMany', 'articleAssignment');
  }
  for (const d of parts.reportDefinitions.values()) checkDefinitionReferences(d, view);
}

// --- Prüfung am Ende eines ChangeSets -----------------------------------------------------------

type FinalOf = <K extends EntityKind>(kind: K, id: string) => EntityTypeMap[K] | undefined;

/**
 * Prüft die Artikel-/Berichts-Invarianten der vom ChangeSet betroffenen Entitäten gegen den Endzustand.
 * `byKind`: Änderungen je Art (ID → Änderung), `finalOf`: Endzustand einer Entität. `mark` setzt den
 * Index der gerade geprüften Änderung für die Fehlermeldung.
 */
export function checkArticleChanges(
  state: DocumentState,
  index: ArticleIndex,
  byKind: Readonly<Record<EntityKind, ReadonlyMap<string, EntityChange>>>,
  finalOf: FinalOf,
  changeIndex: (kind: EntityKind, id: string) => number,
  mark: (index: number, kind: string) => void,
): void {
  const changed = <K extends EntityKind>(kind: K): Iterable<EntityChange & { kind: K }> =>
    byKind[kind].values() as Iterable<EntityChange & { kind: K }>;

  // Geänderte Entitäten je Schlüssel (Nachher-Zustand), lazy je Beziehung
  const memo = new Map<string, Map<string, EntityId[]>>();
  const changedBy = (
    name: string,
    kind: EntityKind,
    keyOf: (after: unknown) => readonly string[],
  ): Map<string, EntityId[]> => {
    let m = memo.get(name);
    if (m !== undefined) return m;
    m = new Map();
    for (const c of byKind[kind].values()) {
      if (c.after === null) continue;
      for (const k of keyOf(c.after)) {
        const list = m.get(k) ?? [];
        list.push(c.id);
        m.set(k, list);
      }
    }
    memo.set(name, m);
    return m;
  };
  function finalList<K extends EntityKind>(
    kind: K,
    existing: readonly EntityId[],
    name: string,
    keyOf: (after: EntityTypeMap[K]) => readonly string[],
    key: string,
  ): EntityTypeMap[K][] {
    const ids = new Set<EntityId>(existing);
    for (const id of changedBy(name, kind, keyOf as (a: unknown) => readonly string[]).get(key) ??
      []) {
      ids.add(id);
    }
    const out: EntityTypeMap[K][] = [];
    for (const id of ids) {
      const v = finalOf(kind, id);
      if (v === undefined) continue;
      if (!keyOf(v).includes(key)) continue;
      out.push(v);
    }
    return out;
  }
  let allDefinitions: ReportDefinition[] | undefined;
  const view: ArticleView = {
    device: (id) => finalOf('device', id),
    stripEntry: (id) => finalOf('stripEntry', id),
    bridge: (id) => finalOf('terminalBridge', id),
    terminalType: (id) => finalOf('terminalType', id),
    cableType: (id) => finalOf('cableType', id),
    titleBlockTemplate: (id) => finalOf('titleBlockTemplate', id),
    article: (id) => finalOf('article', id),
    template: (id) => finalOf('reportTemplate', id),
    cableOfDevice: (deviceId) => {
      const existing = state.getCableByDevice(deviceId);
      return finalList(
        'cable',
        existing === undefined ? [] : [existing.id],
        'cableOfDevice',
        (c) => [c.deviceId],
        deviceId,
      )[0];
    },
    assignmentsOfOwner: (owner) =>
      finalList(
        'articleAssignment',
        index.assignmentsByOwner.get(ownerKey(owner)) ?? [],
        'assignmentsOfOwner',
        (a) => [ownerKey(a.owner)],
        ownerKey(owner),
      ),
    assignmentsOfArticle: (articleId) =>
      finalList(
        'articleAssignment',
        index.assignmentsByArticle.get(articleId) ?? [],
        'assignmentsOfArticle',
        (a) => [a.articleId],
        articleId,
      ),
    articlesWithKey: (k) => {
      const existing = index.articleByKey.get(k);
      return finalList(
        'article',
        existing === undefined ? [] : [existing],
        'articlesWithKey',
        (a) => [articleKeyString(a)],
        k,
      );
    },
    templatesWithName: (n) => {
      const existing = index.templateByName.get(n);
      return finalList(
        'reportTemplate',
        existing === undefined ? [] : [existing],
        'templatesWithName',
        (t) => [t.name],
        n,
      );
    },
    definitions: () => {
      if (allDefinitions !== undefined) return allDefinitions;
      const out: ReportDefinition[] = [];
      for (const id of state.reportDefinitions.keys()) {
        const d = finalOf('reportDefinition', id);
        if (d !== undefined) out.push(d);
      }
      for (const c of changed('reportDefinition')) {
        if (c.before === null && c.after !== null) out.push(c.after);
      }
      allDefinitions = out;
      return out;
    },
  };

  // Zu prüfende Mengen (mit der Änderung, die sie ausgelöst hat, für die Fehlermeldung)
  const at = new Map<string, [number, string]>();
  const want = (set: string, id: string, kind: EntityKind, sourceId: string): void => {
    const k = `${set}\u0000${id}`;
    if (!at.has(k)) at.set(k, [changeIndex(kind, sourceId), kind]);
  };
  const wantOwner = (set: string, o: ArticleOwnerRef, kind: EntityKind, sourceId: string): void =>
    want(set, `${o.kind}\u0000${o.id}`, kind, sourceId);

  for (const c of changed('article')) {
    if (c.after !== null) want('articleKey', c.id, 'article', c.id);
    if (c.after === null) want('articleUsage', c.id, 'article', c.id);
    else if (c.before !== null && c.before.unit !== c.after.unit) {
      // Einheit geändert: `perCableLength` setzt Meterware voraus
      for (const aid of index.assignmentsByArticle.get(c.id) ?? []) {
        want('assignmentRefs', aid, 'article', c.id);
      }
    }
  }
  for (const c of changed('articleAssignment')) {
    if (c.after !== null) {
      want('assignmentRefs', c.id, 'articleAssignment', c.id);
      wantOwner('ownerCount', c.after.owner, 'articleAssignment', c.id);
    }
  }
  // Besitzer gelöscht: ihre Zuordnungen müssen im selben ChangeSet verschwinden
  const ownerGone = (kind: ArticleOwnerRef['kind'], source: EntityKind): void => {
    for (const c of changed(source)) {
      if (c.after === null && c.before !== null) {
        wantOwner('ownerUsage', { kind, id: c.id }, source, c.id);
      }
    }
  };
  ownerGone('device', 'device');
  ownerGone('stripEntry', 'stripEntry');
  ownerGone('terminalBridge', 'terminalBridge');
  ownerGone('terminalType', 'terminalType');
  ownerGone('cableType', 'cableType');
  // Kabel entfällt/wechselt das Device: Zuordnungen nach Kabellänge an diesem Device neu prüfen
  for (const c of changed('cable')) {
    const b = c.before;
    if (b !== null && (c.after === null || c.after.deviceId !== b.deviceId)) {
      for (const aid of index.assignmentsByOwner.get(
        ownerKey({ kind: 'device', id: b.deviceId }),
      ) ?? []) {
        want('assignmentRefs', aid, 'cable', c.id);
      }
    }
  }
  for (const c of changed('reportTemplate')) {
    if (c.after !== null) {
      want('templateName', c.id, 'reportTemplate', c.id);
      if (c.before !== null && c.before.reportKind !== c.after.reportKind) {
        for (const d of view.definitions()) {
          if (d.templateId === c.id) want('definitionRefs', d.id, 'reportTemplate', c.id);
        }
      }
    } else {
      want('templateUsage', c.id, 'reportTemplate', c.id);
    }
  }
  for (const c of changed('reportDefinition')) {
    if (c.after !== null) want('definitionRefs', c.id, 'reportDefinition', c.id);
  }
  for (const c of changed('titleBlockTemplate')) {
    if (c.after === null) want('frameUsage', c.id, 'titleBlockTemplate', c.id);
  }

  const count = (kind: EntityKind): number => {
    let d = 0;
    for (const c of byKind[kind].values())
      d += (c.after === null ? 0 : 1) - (c.before === null ? 0 : 1);
    return d;
  };
  const limits: [EntityKind, number, number][] = [
    ['article', state.articles.size, ArticleLimits.maxArticlesPerProject],
    ['articleAssignment', state.articleAssignments.size, ArticleLimits.maxAssignmentsPerProject],
    ['reportTemplate', state.reportTemplates.size, ReportTemplateLimits.maxTemplates],
    ['reportDefinition', state.reportDefinitions.size, ReportDefinitionLimits.maxDefinitions],
  ];
  for (const [kind, size, max] of limits) {
    if (byKind[kind].size > 0 && size + count(kind) > max) fail('tooMany', kind);
  }

  for (const [k, [i, kind]] of at) {
    mark(i, kind);
    const sep = k.indexOf('\u0000');
    const set = k.slice(0, sep);
    const rest = k.slice(sep + 1);
    switch (set) {
      case 'articleKey': {
        const a = view.article(rest);
        if (a !== undefined) checkArticleKeyUnique(a, view);
        break;
      }
      case 'articleUsage':
        checkArticleUsage(rest, view);
        break;
      case 'assignmentRefs': {
        const a = finalOf('articleAssignment', rest);
        if (a !== undefined) checkAssignmentReferences(a, view);
        break;
      }
      case 'ownerCount':
      case 'ownerUsage': {
        const s = rest.indexOf('\u0000');
        const owner = { kind: rest.slice(0, s), id: rest.slice(s + 1) } as ArticleOwnerRef;
        if (set === 'ownerCount') checkOwnerAssignmentCount(owner, view);
        else checkOwnerUsage(owner, view);
        break;
      }
      case 'templateName': {
        const t = view.template(rest);
        if (t !== undefined) checkTemplateNameUnique(t, view);
        break;
      }
      case 'templateUsage':
        checkTemplateUsage(rest, view);
        break;
      case 'definitionRefs': {
        const d = finalOf('reportDefinition', rest);
        if (d !== undefined) checkDefinitionReferences(d, view);
        break;
      }
      case 'frameUsage':
        checkFrameTemplateUsage(rest, view);
        break;
    }
  }
  mark(-1, '');
}
