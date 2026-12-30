import type { Command } from '../contracts/commands';
import type { SymbolInstanceObject } from '../contracts/device';
import type { DeviceFunctionCommandFactories } from '../contracts/deviceFunctions';
import type { EntityId } from '../contracts/document';
import { prepareSwap } from '../deviceFunctions/swap';
import { ok } from '../result';
import { assignArticle } from './articles';
import { ChangeBuilder } from './builder';
import { numberNewContacts } from './deviceSupport';
import { placeSymbol } from './devices';
import { failResult, isLayerLocked } from './helpers';
import { sequenceCommands } from './sequence';

/** Befehle zu Funktionen am Artikel (Contract `DeviceFunctionCommandFactories`, ADR 0087, 0089). */

const PlaceLabel = 'commands.placeDeviceFromArticle';

const rejected = (labelKey: string, reason: string): Command => ({
  labelKey,
  prepare: () => failResult(reason),
});

export const placeDeviceFromArticle: DeviceFunctionCommandFactories['placeDeviceFromArticle'] = ({
  place,
  article,
}) => {
  if (place.device.type !== 'new') return rejected(PlaceLabel, 'deviceRequired');
  let main: SymbolInstanceObject | undefined;
  return sequenceCommands(
    PlaceLabel,
    placeSymbol(place),
    (_state, changes) => {
      main = changes.changes
        .map((c) => (c.kind === 'pageObject' && c.before === null ? c.after : null))
        .find((o): o is SymbolInstanceObject => o?.kind === 'symbol');
      const deviceId = main?.deviceId;
      return deviceId === undefined || deviceId === null
        ? rejected(PlaceLabel, 'deviceRequired')
        : assignArticle({ ...article, owners: [{ kind: 'device', id: deviceId }] });
    },
    () => ({
      labelKey: PlaceLabel,
      prepare({ state }) {
        const b = new ChangeBuilder(state);
        // Ohne Vorrat behält das Hauptsymbol seine Vorgaben wie jedes Symbol an einem neuen Gerät.
        if (main !== undefined) numberNewContacts(b, [main.id], { placing: true, stockOnly: true });
        return ok(b.build());
      },
    }),
  );
};

export const swapArticle: DeviceFunctionCommandFactories['swapArticle'] = (input) => ({
  labelKey: 'commands.swapArticle',
  prepare({ state, generateId }) {
    const prepared = prepareSwap(state, input, generateId);
    if (!prepared.ok) return prepared;
    const { builder: b, plan } = prepared.value;
    const rowKey = (objectId: EntityId, poleIndex: number): string =>
      `${objectId}/${String(poleIndex)}`;
    const keep = new Set((input.keepNames ?? []).map((k) => rowKey(k.objectId, k.poleIndex)));
    // Kontaktart je Durchgang: Ein behaltener Kontakt behält auch seinen gemeinsamen Anschluss, also die ganze Gruppe.
    const kept = new Set(
      plan.rows.flatMap(({ drawn: d }) =>
        keep.has(rowKey(d.objectId, d.poleIndex))
          ? d.connectionIds.map((id) => `${d.objectId}/${id}`)
          : [],
      ),
    );
    for (const { drawn, action, toNames } of plan.rows) {
      if (action !== 'renamed' || toNames === null) continue;
      if (keep.has(rowKey(drawn.objectId, drawn.poleIndex))) continue;
      const inst = b.instance(drawn.objectId);
      const definition = inst === undefined ? undefined : b.symbol(inst.symbolId)?.definition;
      if (inst === undefined || definition === undefined) continue;
      if (
        definition.pathContactKinds !== undefined &&
        drawn.connectionIds.some((id) => kept.has(`${drawn.objectId}/${id}`))
      ) {
        continue;
      }
      if (isLayerLocked(state, inst.layerId)) return failResult('layerLocked', { id: inst.id });
      const defaults = new Map(definition.connections.map((c) => [c.id, c.defaultName]));
      const names = new Map(Object.entries(inst.connectionNames));
      drawn.connectionIds.forEach((id, i) => {
        const name = toNames[i] ?? '';
        if (name === defaults.get(id)) names.delete(id);
        else names.set(id, name);
      });
      b.putObject({ ...inst, connectionNames: Object.fromEntries(names) });
    }
    return ok(b.build());
  },
});

export const deviceFunctionCommandFactories: DeviceFunctionCommandFactories = {
  placeDeviceFromArticle,
  swapArticle,
};
