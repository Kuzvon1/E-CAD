import type { Device } from '../../contracts/device';
import type { EntityId } from '../../contracts/document';
import { PlcSignalTypeInfo } from '../../contracts/plc';
import type { RuleTarget } from '../../contracts/ruleCheck';
import type { CustomRuleObject } from '../../contracts/ruleConfig';
import { formatPlcAddress } from '../../plc/address';
import { structureChainCodes } from '../deviceDesignation';
import { formatPageDesignation } from '../designation';
import { isElectricalPage } from '../discipline';
import { type CheckContext, devicePageIds, objectTarget } from '../check/context';

/**
 * Prüfobjekte eigener Regeln: je Objektart die Entitäten mit Feldwerten und Sprungziel. Werte werden erst beim
 * Zugriff berechnet.
 */

/** `null` = Zahl fehlt. */
export type FieldValue = string | number | boolean | null;

/** Feldwert samt abgeleiteter Formen, je Objekt und Feld einmal je Prüflauf berechnet. */
export interface FieldMemo {
  readonly value: FieldValue;
  folded?: string;
  chars?: readonly string[];
  hash?: string;
}

export interface Subject {
  readonly id: EntityId;
  readonly value: (field: string, propertyKey: string) => FieldValue;
  readonly designation: () => string;
  readonly targets: () => readonly RuleTarget[];
  /** Betroffene Seiten; fehlt = projektweit. */
  readonly pageIds?: () => readonly EntityId[];
}

const own = (record: Readonly<Record<string, string>>, key: string): string =>
  Object.hasOwn(record, key) ? (record[key] ?? '') : '';

function deviceName(ctx: CheckContext, id: EntityId): string {
  const d = ctx.state.devices.get(id);
  return d === undefined ? '' : ctx.deviceDesignation(d);
}

const devicePages = (ctx: CheckContext, id: EntityId) => (): readonly EntityId[] => {
  const pages = devicePageIds(ctx, id);
  // Ohne Darstellung: Befund gilt projektweit (alle Seiten).
  return pages.length > 0 ? pages : ctx.pages.map((p) => p.id);
};

const chain = (ctx: CheckContext, id: EntityId | null): string =>
  structureChainCodes(id, ctx.state.structureNodes).join('.');

function functionKindOf(ctx: CheckContext, device: Device): string {
  let first = '';
  for (const id of ctx.state.getDeviceObjectIds(device.id)) {
    const o = ctx.state.pageObjects.get(id);
    if (o?.kind !== 'symbol') continue;
    const kind = ctx.state.projectSymbols.get(o.symbolId)?.definition.functionKind ?? '';
    if (o.role === 'main') return kind;
    if (first === '') first = kind;
  }
  return first;
}

function* devices(ctx: CheckContext): Iterable<Subject> {
  for (const d of ctx.state.devices.values()) {
    yield {
      id: d.id,
      designation: () => ctx.deviceDesignation(d),
      targets: () => [{ type: 'device', deviceId: d.id }],
      pageIds: devicePages(ctx, d.id),
      value(field, key) {
        switch (field) {
          case 'designation':
            return ctx.deviceDesignation(d);
          case 'productCode':
            return d.productCode;
          case 'functionText':
            return d.description;
          case 'functionKind':
            return functionKindOf(ctx, d);
          case 'functionDesignation':
            return chain(ctx, d.functionNodeId);
          case 'locationDesignation':
            return chain(ctx, d.locationNodeId);
          case 'property':
            return own(d.properties, key);
          case 'articleCount':
            return ctx.state.getAssignmentIds({ kind: 'device', id: d.id }).length;
          case 'representationCount':
            return ctx.state.getDeviceObjectIds(d.id).length;
          default:
            return null;
        }
      },
    };
  }
}

function* pages(ctx: CheckContext): Iterable<Subject> {
  for (const p of ctx.pages) {
    const designation = (): string =>
      formatPageDesignation(
        structureChainCodes(p.functionNodeId, ctx.state.structureNodes),
        structureChainCodes(p.locationNodeId, ctx.state.structureNodes),
        p.number,
        ctx.state.settings.designationStyle,
      );
    yield {
      id: p.id,
      designation,
      targets: () => [{ type: 'page', pageId: p.id }],
      pageIds: () => [p.id],
      value(field, key) {
        switch (field) {
          case 'designation':
            return designation();
          case 'title':
            return p.title;
          case 'kind':
            return p.kind;
          case 'format':
            return p.format;
          case 'property':
            return own(p.fieldValues, key);
          case 'objectCount':
            return ctx.state.getPageObjectIds(p.id).length;
          default:
            return null;
        }
      },
    };
  }
}

function* wires(ctx: CheckContext): Iterable<Subject> {
  for (const page of ctx.pages) {
    // M11: Nur Linien elektrischer Seiten sind Leitungen.
    if (!isElectricalPage(ctx.state, page.id)) continue;
    for (const w of ctx.objectsOnPage(page.id)) {
      if (w.kind !== 'wire') continue;
      const net = () => ctx.connectivity.netOfObject(w.id);
      yield {
        id: w.id,
        designation: () => w.attributes.number || (net()?.name ?? ''),
        targets: () => [objectTarget(w)],
        pageIds: () => [w.pageId],
        value(field) {
          switch (field) {
            case 'number':
              return w.attributes.number;
            case 'color':
              return w.attributes.color ?? '';
            case 'net':
              return net()?.name ?? '';
            case 'potentialType': {
              const n = net();
              const ids = n?.potentialIds.length
                ? n.potentialIds
                : (n?.propagatedPotentialIds ?? []);
              return [...new Set(ids.map((id) => ctx.state.potentials.get(id)?.type ?? ''))]
                .sort()
                .join('; ');
            }
            case 'crossSection':
              return w.attributes.crossSection === null ? null : w.attributes.crossSection / 1000;
            case 'hasCableCore':
              return w.cableCoreId !== undefined;
            default:
              return null;
          }
        },
      };
    }
  }
}

function* terminals(ctx: CheckContext): Iterable<Subject> {
  for (const e of ctx.state.stripEntries.values()) {
    if (e.kind !== 'terminal') continue;
    const strip = ctx.state.terminalStrips.get(e.stripId);
    if (strip === undefined) continue;
    const stripName = (): string => deviceName(ctx, strip.deviceId);
    const designation = (): string => `${stripName()}:${e.name}`;
    const shown = () =>
      ctx.state.getStripEntryUsage(e.id).flatMap((u) => {
        const o = ctx.state.pageObjects.get(u.objectId);
        return o === undefined ? [] : [o];
      });
    yield {
      id: e.id,
      designation,
      targets: () => {
        const first = shown()[0];
        return first === undefined
          ? [{ type: 'device', deviceId: strip.deviceId }]
          : [objectTarget(first)];
      },
      pageIds: () => {
        const ids = [...new Set(shown().map((o) => o.pageId))];
        return ids.length > 0 ? ids : devicePages(ctx, strip.deviceId)();
      },
      value(field) {
        switch (field) {
          case 'designation':
            return designation();
          case 'strip':
            return stripName();
          case 'remark':
            return e.description;
          case 'typeName':
            return e.terminalTypeId === null
              ? ''
              : (ctx.state.terminalTypes.get(e.terminalTypeId)?.name ?? '');
          case 'hasRepresentation':
            return ctx.state.getStripEntryUsage(e.id).length > 0;
          default:
            return null;
        }
      },
    };
  }
}

function* cables(ctx: CheckContext): Iterable<Subject> {
  if (ctx.state.cables.size === 0) return;
  const cores = new Map<EntityId, EntityId[]>();
  for (const core of ctx.state.cableCores.values()) {
    const list = cores.get(core.cableId);
    if (list === undefined) cores.set(core.cableId, [core.id]);
    else list.push(core.id);
  }
  for (const c of ctx.state.cables.values()) {
    const designation = (): string => deviceName(ctx, c.deviceId);
    yield {
      id: c.id,
      designation,
      targets: () => [{ type: 'device', deviceId: c.deviceId }],
      pageIds: devicePages(ctx, c.deviceId),
      value(field) {
        switch (field) {
          case 'designation':
            return designation();
          case 'typeName':
            return c.cableTypeId === null
              ? ''
              : (ctx.state.cableTypes.get(c.cableTypeId)?.name ?? '');
          case 'functionText':
            return ctx.state.devices.get(c.deviceId)?.description ?? '';
          case 'length':
            return c.length;
          case 'coreCount':
            return cores.get(c.id)?.length ?? 0;
          case 'reserveCount':
            return (cores.get(c.id) ?? []).filter((id) => ctx.state.getCoreWireIds(id).length === 0)
              .length;
          default:
            return null;
        }
      },
    };
  }
}

function* potentials(ctx: CheckContext): Iterable<Subject> {
  for (const p of ctx.state.potentials.values()) {
    yield {
      id: p.id,
      designation: () => p.name,
      targets: () => [{ type: 'potential', potentialId: p.id }],
      value(field) {
        switch (field) {
          case 'name':
            return p.name;
          case 'type':
            return p.type;
          case 'voltage':
            return p.voltage;
          case 'description':
            return p.description;
          default:
            return null;
        }
      },
    };
  }
}

function* plcChannels(ctx: CheckContext): Iterable<Subject> {
  if (ctx.state.plcChannels.size === 0) return;
  for (const a of ctx.plcAssignments().channels.values()) {
    const channel = ctx.state.plcChannels.get(a.channelId);
    const module = ctx.state.plcModules.get(a.moduleId);
    if (channel === undefined || module === undefined) continue;
    const moduleName = (): string => deviceName(ctx, module.deviceId);
    const designation = (): string => `${moduleName()}:${channel.name}`;
    yield {
      id: channel.id,
      designation,
      targets: () => {
        const r = a.representations[0];
        return r === undefined
          ? [{ type: 'device', deviceId: module.deviceId }]
          : [objectTarget({ id: r.objectId, pageId: r.pageId })];
      },
      pageIds: () =>
        a.representations.length > 0
          ? a.representations.map((r) => r.pageId)
          : devicePages(ctx, module.deviceId)(),
      value(field) {
        switch (field) {
          case 'module':
            return moduleName();
          case 'name':
            return channel.name;
          case 'address':
            return channel.address === null || !(channel.signalType in PlcSignalTypeInfo)
              ? ''
              : formatPlcAddress(
                  channel.signalType,
                  channel.address,
                  ctx.state.settings.plc.addressStyle,
                );
          case 'tagName':
            return channel.tagName;
          case 'comment':
            return a.effectiveComment;
          case 'signalType':
            return channel.signalType;
          case 'connected':
            return a.status === 'connected';
          default:
            return null;
        }
      },
    };
  }
}

function* articles(ctx: CheckContext): Iterable<Subject> {
  for (const a of ctx.state.articles.values()) {
    const designation = (): string => `${a.manufacturer} ${a.orderNumber}`;
    yield {
      id: a.id,
      designation,
      targets: () => [{ type: 'article', articleId: a.id }],
      value(field, key) {
        switch (field) {
          case 'manufacturer':
            return a.manufacturer;
          case 'orderNumber':
            return a.orderNumber;
          case 'typeDesignation':
            return a.typeDesignation;
          case 'description':
            return a.description;
          case 'eclassCode':
            return a.eclassCode;
          case 'property':
            return own(a.properties, key);
          case 'hasPrice':
            return a.price !== null;
          case 'hasDimensions':
            return Object.values(a.dimensions).some((v) => v !== null);
          default:
            return null;
        }
      },
    };
  }
}

function* graphicTexts(ctx: CheckContext): Iterable<Subject> {
  for (const page of ctx.pages) {
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'text') continue;
      yield {
        id: o.id,
        designation: () => o.content,
        targets: () => [objectTarget(o)],
        pageIds: () => [o.pageId],
        value(field) {
          switch (field) {
            case 'content':
              return o.content;
            case 'layer': {
              const layer = ctx.state.layers.get(o.layerId);
              return layer === undefined ? '' : layer.name || (layer.builtinKey ?? '');
            }
            case 'height':
              return o.height / 100;
            default:
              return null;
          }
        },
      };
    }
  }
}

export const CustomRuleSubjects: Readonly<
  Record<CustomRuleObject, (ctx: CheckContext) => Iterable<Subject>>
> = {
  device: devices,
  page: pages,
  wire: wires,
  terminal: terminals,
  cable: cables,
  potential: potentials,
  plcChannel: plcChannels,
  article: articles,
  graphicText: graphicTexts,
};
