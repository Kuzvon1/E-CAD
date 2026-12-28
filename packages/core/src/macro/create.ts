import { BuiltinIds, type EntityId, type PageObject } from '../contracts/document';
import type { Device } from '../contracts/device';
import type { ClipboardPayload } from '../contracts/editing';
import { MacroFormat, type CreateMacro, type Macro, type MacroNotice } from '../contracts/macro';
import type { Article } from '../contracts/articles';
import type { DocumentState } from '../contracts/commands';
import { copyToClipboard, defaultLayerFor } from '../commands/clipboard';
import { failResult } from '../commands/helpers';
import { withoutChannels } from '../commands/plcSupport';
import { err, ok } from '../result';
import { getPageDiscipline } from '../rules/discipline';
import { findMarkers } from './placeholders';
import { validateMacroFile } from './validate';

/** Makro aus einem Ausschnitt einer Seite erstellen (contracts/macro.ts `CreateMacro`, ADR 0065). */

const BuiltinLayers: ReadonlySet<string> = new Set(Object.values(BuiltinIds.layers));

/**
 * Ohne Struktur können zwei Betriebsmittel dasselbe Kennzeichen tragen (z. B. `-K1` an zwei Orten); das zweite
 * bekommt die nächste freie Nummer.
 */
function uniqueCodes(devices: readonly Device[]): Device[] {
  const used = new Set(devices.map((d) => d.productCode));
  const seen = new Set<string>();
  return devices.map((d) => {
    let code = d.productCode;
    if (code !== '' && seen.has(code)) {
      const letters = code.replace(/[0-9]+$/, '');
      for (let n = 1; used.has(code) || seen.has(code); n++) code = `${letters}${String(n)}`;
    }
    seen.add(code);
    return { ...d, productCode: code, functionNodeId: null, locationNodeId: null };
  });
}

function withoutProjectBinding(o: PageObject): PageObject {
  const layered = BuiltinLayers.has(o.layerId) ? o : { ...o, layerId: defaultLayerFor(o) };
  if (layered.kind === 'symbol') return withoutChannels(layered);
  if (layered.kind === 'wire') {
    return {
      ...layered,
      attributes: { ...layered.attributes, number: '', numberSource: 'none' },
    };
  }
  return layered;
}

/** Artikel, die erst ein Wertesatz benutzt, gehören mit in die Datei. */
function valueArticles(
  state: DocumentState,
  data: Pick<Macro, 'placeholders' | 'valueSets'>,
  content: ClipboardPayload,
): readonly Article[] {
  const articles = new Map((content.articles ?? []).map((a) => [a.id, a] as const));
  for (const p of data.placeholders) {
    if (p.kind !== 'article') continue;
    for (const value of [p.defaultValue, ...data.valueSets.map((s) => s.values[p.key])]) {
      const article = value === undefined ? undefined : state.articles.get(value);
      if (article !== undefined) articles.set(article.id, article);
    }
  }
  return [...articles.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export const createMacro: CreateMacro = (state, objectIds, data) => {
  const selected: PageObject[] = [];
  const notices: MacroNotice[] = [];
  for (const id of new Set(objectIds)) {
    const o = state.pageObjects.get(id);
    if (o === undefined) continue;
    if (o.kind === 'cabinetView') notices.push({ code: 'cabinetViewDropped', objectId: id });
    else selected.push(o);
  }
  const first = selected[0];
  if (first === undefined) return failResult('macroEmpty');
  if (selected.some((o) => o.pageId !== first.pageId)) return failResult('macroSeveralPages');

  const ids = new Set(selected.map((o) => o.id));
  const copy = copyToClipboard(state, [...ids], '', { wireCables: true });
  const owners = new Set<EntityId>([
    ...(copy.terminalStrips ?? []).map((s) => s.deviceId),
    ...(copy.cables ?? []).map((c) => c.deviceId),
  ]);
  for (const d of copy.devices) {
    if (owners.has(d.id)) continue;
    const outside = state.getDeviceObjectIds(d.id).some((id) => {
      return state.pageObjects.get(id)?.kind === 'symbol' && !ids.has(id);
    });
    if (outside) notices.push({ code: 'devicePartial', deviceId: d.id });
  }
  for (const o of copy.objects) {
    const before = state.pageObjects.get(o.id);
    if (o.kind !== 'wire' || before?.kind !== 'wire') continue;
    const cut = (['from', 'to'] as const).some(
      (end) => o[end].type === 'free' && before[end].type !== 'free',
    );
    if (cut) notices.push({ code: 'wireCut', objectId: o.id });
  }

  // Die Fachrichtung steht am Makro selbst.
  const { discipline: _source, ...payload } = copy;
  const content: ClipboardPayload = {
    ...payload,
    objects: copy.objects.map(withoutProjectBinding),
    devices: uniqueCodes(copy.devices),
  };
  const articles = valueArticles(state, data, content);
  const macro: Macro = {
    ...data,
    discipline: getPageDiscipline(state, first.pageId),
    content: articles.length === 0 ? content : { ...content, articles },
  };
  const checked = validateMacroFile(
    { format: MacroFormat.id, formatVersion: MacroFormat.version, macro },
    { unknownFields: 'reject' },
  );
  if (!checked.ok) return err(checked.error);

  const markers = findMarkers(macro.content);
  for (const p of macro.placeholders) {
    const used = p.kind === 'text' ? markers.has(p.key) : p.bindings.length > 0;
    if (!used) notices.push({ code: 'placeholderUnused', key: p.key });
  }
  return ok({ macro, notices });
};
