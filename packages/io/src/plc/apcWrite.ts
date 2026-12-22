/** AutomationML-Schreiber nach AR APC 1.4.0, CAEX 2.15 (Contract `WritePlcApc`, ADR 0057). */
import type { PlcApcDevice, PlcApcModel, PlcApcModule, PlcApcTag, WritePlcApc } from '@ecad/core';
import { PlcApcNames, PlcExchangeLimits, ecadError, err, ok, validatePlcApc } from '@ecad/core';
import { encodeUtf8 } from '../bytes';
import {
  ApcInterfaces,
  ApcRoles,
  Caex2SchemaLocation,
  ChannelTypeText,
  IoTypeText,
  ItemTypeText,
  LibraryAlias,
  NodeEthernetRole,
  WriterId,
  XsiNamespace,
  role,
} from './apcNames';
import { uuidFromPath } from './uuid';
import { InvalidXmlChar, XmlWriter, attr } from './xmlWrite';

type Path = readonly (string | number)[];

const id = (path: Path): string => uuidFromPath(['apc', ...path.map(String)]);

/** Verweis auf eine Schnittstelle nach AR APC 5.2.8: `ID:Name`, bei Sonderzeichen geklammert. */
function partner(elementId: string, name: string): string {
  return /[@.:/[\]]/.test(name)
    ? `[${elementId}]:[${name.replace(/[[\]]/g, '\\$&')}]`
    : `${elementId}:${name}`;
}

class ApcWriter extends XmlWriter {
  /** Ohne `text` entfällt das Attribut, mit `''` bleibt ein leerer Wert. */
  attribute(name: string, text: string | undefined, type = 'xs:string'): void {
    if (text === undefined) return;
    this.block('Attribute', attr('Name', name) + attr('AttributeDataType', type), () => {
      this.leaf('Value', '', text);
    });
  }

  interface(name: string, classPath: string, path: Path, body?: () => void): void {
    const attributes =
      attr('Name', name) + attr('ID', id(path)) + attr('RefBaseClassPath', classPath);
    if (body === undefined) this.leaf('ExternalInterface', attributes);
    else this.block('ExternalInterface', attributes, body);
  }

  element(
    name: string,
    roleName: string,
    path: Path,
    body: () => void,
    supported?: string,
  ): string {
    const elementId = id(path);
    this.block('InternalElement', attr('Name', name) + attr('ID', elementId), () => {
      body();
      if (supported !== undefined) {
        this.leaf('SupportedRoleClass', attr('RefRoleClassPath', supported));
      }
      this.leaf('RoleRequirements', attr('RefBaseRoleClassPath', role(roleName)));
    });
    return elementId;
  }
}

/** Verbindung Kanal ↔ Symbol; die ID der Baugruppe steht erst nach allen Geräten fest. */
interface Link {
  readonly moduleKey: string;
  readonly channel: string;
  readonly tag: string;
}

/** Geplante Schnittstelle einer Baugruppe: je Netz eine, mit Teilnehmer. */
interface Port {
  readonly subnet: number;
  readonly address: string;
  readonly deviceName: string | undefined;
  /** Nummer des E/A-Systems, wenn diese Schnittstelle Master ist. */
  ioSystem: number | null;
  /** Schlüssel des Masters, an dessen E/A-System diese Schnittstelle hängt. */
  master: Port | null;
  endpoint: string;
  nodeEndpoint: string;
  ioEndpoint: string;
}

interface Plan {
  readonly ports: ReadonlyMap<string, readonly Port[]>;
  readonly tables: ReadonlyMap<string, readonly Tagged[]>;
  readonly paths: ReadonlyMap<string, Path>;
}

interface Tagged {
  readonly tag: PlcApcTag;
  readonly channelPath: Path;
  readonly channelName: string;
  readonly module: PlcApcModule;
}

/**
 * ID-Pfad je Baugruppe: Gerät, Name, Platz; Gleichnamige am selben Platz werden durchgezählt.
 */
function modulePaths(model: PlcApcModel): ReadonlyMap<string, Path> {
  const out = new Map<string, Path>();
  const seen = new Map<string, number>();
  for (const device of model.devices) {
    for (const module of device.modules) {
      const base = [device.name, module.name, module.rack, module.slot ?? ''];
      const key = JSON.stringify(base);
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      out.set(module.key, [...base, n]);
    }
  }
  return out;
}

/** Was die Empfehlung nicht ausdrücken kann, wird abgelehnt statt still weggelassen. */
class Unrepresentable extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

function plan(model: PlcApcModel): Plan {
  const ports = new Map<string, Port[]>();
  model.subnets.forEach((subnet, i) => {
    for (const node of subnet.nodes) {
      const list = ports.get(node.moduleKey) ?? [];
      ports.set(node.moduleKey, list);
      list.push({
        subnet: i,
        address: node.address,
        deviceName: node.deviceName,
        ioSystem: null,
        master: null,
        endpoint: '',
        nodeEndpoint: '',
        ioEndpoint: '',
      });
    }
  });

  // E/A-System: erstes Netz, in dem Steuerung und dezentrale Station einen Teilnehmer haben. Master bzw. Slave
  // ist je Gerät der erste Teilnehmer des Netzes.
  const deviceOfModule = new Map(
    model.devices.flatMap((d) => d.modules.map((m) => [m.key, d.name] as const)),
  );
  const moduleOfDevice = new Map<string, Map<number, Port>>();
  model.subnets.forEach((subnet, i) => {
    for (const node of subnet.nodes) {
      const device = deviceOfModule.get(node.moduleKey) ?? '';
      const bySubnet = moduleOfDevice.get(device) ?? new Map<number, Port>();
      moduleOfDevice.set(device, bySubnet);
      const port = ports.get(node.moduleKey)?.find((p) => p.subnet === i);
      if (port !== undefined && !bySubnet.has(i)) bySubnet.set(i, port);
    }
  });
  let ioSystems = 0;
  for (const device of model.devices) {
    if (device.controller === null) continue;
    const own = moduleOfDevice.get(device.name);
    const theirs = moduleOfDevice.get(device.controller);
    const shared = [...(own?.keys() ?? [])]
      .filter((s) => theirs?.has(s) === true)
      .sort((a, b) => a - b)[0];
    const slave = shared === undefined ? undefined : own?.get(shared);
    const master = shared === undefined ? undefined : theirs?.get(shared);
    if (slave === undefined || master === undefined) {
      throw new Unrepresentable('controllerWithoutSubnet');
    }
    master.ioSystem ??= ++ioSystems;
    slave.master = master;
  }

  // Symboltabellen: Zentralbaugruppe des Geräts, sonst der Steuerung, sonst die einzige der Datei.
  const cpuOfDevice = new Map(
    model.devices.map((d) => [d.name, d.modules.find((m) => m.itemType === 'cpu')?.key]),
  );
  const cpus = model.devices.flatMap((d) => d.modules.filter((m) => m.itemType === 'cpu'));
  const onlyCpu = cpus.length === 1 ? cpus[0]?.key : undefined;
  const paths = modulePaths(model);
  const tables = new Map<string, Tagged[]>();
  const names = new Map<string, Set<string>>();
  for (const device of model.devices) {
    const owner =
      cpuOfDevice.get(device.name) ??
      (device.controller === null ? undefined : cpuOfDevice.get(device.controller)) ??
      onlyCpu;
    for (const module of device.modules) {
      for (const c of module.channels) {
        if (c.tag === null) continue;
        if (owner === undefined) throw new Unrepresentable('tagWithoutCpu');
        const used = names.get(owner) ?? new Set<string>();
        names.set(owner, used);
        if (used.has(c.tag.name)) throw new Unrepresentable('duplicateTag');
        used.add(c.tag.name);
        const table = tables.get(owner) ?? [];
        tables.set(owner, table);
        table.push({
          tag: c.tag,
          module,
          channelName: c.name,
          channelPath: [...(paths.get(module.key) ?? []), c.type, c.ioType, c.number],
        });
      }
    }
    let rack = -1;
    for (const module of device.modules) {
      if (module.rack < rack) throw new Unrepresentable('modulesNotGroupedByRack');
      rack = module.rack;
    }
  }
  return { ports, tables, paths };
}

function writeDevice(
  w: ApcWriter,
  model: PlcApcModel,
  device: PlcApcDevice,
  planned: Plan,
  links: Link[],
  places: Map<string, string>,
): void {
  w.element(device.name, ApcRoles.device, ['device', device.name], () => {
    w.attribute('Comment', device.comment);
    const racks = [...new Set(device.modules.map((m) => m.rack))];
    for (const rack of racks) {
      w.element(`Rack_${String(rack)}`, ApcRoles.deviceItem, ['rack', device.name, rack], () => {
        w.attribute('PositionNumber', String(rack), 'xs:int');
        w.attribute('BuiltIn', 'false', 'xs:boolean');
        w.attribute('TypeIdentifier', PlcApcNames.genericRackType);
        for (const module of device.modules) {
          if (module.rack !== rack) continue;
          const path: Path = ['module', ...(planned.paths.get(module.key) ?? [])];
          places.set(module.key, id(path));
          writeModule(w, model, module, path, planned, links);
        }
      });
    }
  });
}

function writeModule(
  w: ApcWriter,
  model: PlcApcModel,
  module: PlcApcModule,
  path: Path,
  planned: Plan,
  links: Link[],
): void {
  const table = planned.tables.get(module.key);
  w.element(module.name, ApcRoles.deviceItem, path, () => {
    w.attribute('TypeName', module.typeName);
    w.attribute(
      'DeviceItemType',
      module.itemType === 'other' ? undefined : ItemTypeText[module.itemType],
    );
    w.attribute('PositionNumber', module.slot === null ? undefined : String(module.slot), 'xs:int');
    w.attribute('BuiltIn', 'false', 'xs:boolean');
    w.attribute('TypeIdentifier', module.typeIdentifier ?? undefined);
    w.attribute('Manufacturer', module.manufacturer);
    w.attribute('PlantDesignation IEC', module.plantDesignation);
    w.attribute('LocationIdentifier IEC', module.locationDesignation);
    w.attribute('ProductDesignation IEC', module.productDesignation);
    w.attribute('Comment', module.comment);
    if (module.addresses.length > 0) {
      w.block('Attribute', attr('Name', 'Address'), () => {
        module.addresses.forEach((a, i) => {
          w.block('Attribute', attr('Name', String(i + 1)), () => {
            w.attribute('StartAddress', String(a.startAddress), 'xs:int');
            w.attribute('Length', a.length === null ? undefined : String(a.length), 'xs:int');
            w.attribute('IoType', IoTypeText[a.ioType]);
            w.attribute('BitOffset', String(a.bitOffset), 'xs:int');
          });
        });
      });
    }
    for (const c of module.channels) {
      const channelPath: Path = [...path.slice(1), c.type, c.ioType, c.number];
      w.interface(c.name, ApcInterfaces.channel, ['channel', ...channelPath], () => {
        w.attribute('Type', ChannelTypeText[c.type]);
        w.attribute('IoType', IoTypeText[c.ioType]);
        w.attribute('Number', String(c.number), 'xs:int');
        w.attribute('Length', c.length === null ? undefined : String(c.length), 'xs:int');
      });
    }
    if (table !== undefined) {
      const tablePath: Path = ['tagTable', ...path];
      w.element(PlcApcNames.tagTable, ApcRoles.tagTable, tablePath, () => {
        for (const { tag, channelPath } of table) {
          // Die ID hängt am Kanal, damit ein geänderter Symbolname dieselbe behält.
          w.interface(tag.name, ApcInterfaces.tag, ['tag', ...channelPath], () => {
            w.attribute('DataType', tag.dataType);
            w.attribute('IoType', tag.ioType === null ? undefined : IoTypeText[tag.ioType]);
            w.attribute(
              'LogicalAddress',
              tag.logicalAddress === '' ? undefined : tag.logicalAddress,
            );
            w.attribute('Comment', tag.comment);
          });
        }
      });
    }
    (planned.ports.get(module.key) ?? []).forEach((port) => {
      const subnet = model.subnets[port.subnet]?.name ?? '';
      const interfacePath: Path = ['interface', ...path, subnet];
      const name = `Interface_${String(port.subnet + 1)}`;
      const elementId = w.element(name, ApcRoles.communicationInterface, interfacePath, () => {
        w.attribute('BuiltIn', 'true', 'xs:boolean');
        w.attribute('Label', subnet);
        w.interface('LogicalEndPoint', ApcInterfaces.logicalEndPoint, ['end', ...interfacePath]);
        const nodePath: Path = ['node', ...interfacePath];
        const nodeId = w.element(
          'Node',
          ApcRoles.node,
          nodePath,
          () => {
            w.attribute('Type', model.subnets[port.subnet]?.type ?? '');
            w.attribute('NetworkAddress', port.address);
            w.attribute('ProfinetDeviceName', port.deviceName);
            w.interface('LogicalEndPoint', ApcInterfaces.logicalEndPoint, ['end', ...nodePath]);
          },
          port.deviceName === undefined ? undefined : NodeEthernetRole,
        );
        port.nodeEndpoint = partner(nodeId, 'LogicalEndPoint');
        if (port.ioSystem !== null) {
          const ioPath: Path = ['ioSystem', ...interfacePath];
          const ioId = w.element(
            `IoSystem_${String(port.ioSystem)}`,
            ApcRoles.ioSystem,
            ioPath,
            () => {
              w.attribute('Number', String(port.ioSystem), 'xs:int');
              w.interface('LogicalEndPoint', ApcInterfaces.logicalEndPoint, ['end', ...ioPath]);
            },
          );
          port.ioEndpoint = partner(ioId, 'LogicalEndPoint');
        }
      });
      port.endpoint = partner(elementId, 'LogicalEndPoint');
    });
  });
  if (table !== undefined) {
    const tableId = id(['tagTable', ...path]);
    for (const { tag, channelName, module: owner } of table) {
      links.push({ moduleKey: owner.key, channel: channelName, tag: partner(tableId, tag.name) });
    }
  }
}

const DateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const failed = (reason: string, detail: string) =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

export const writePlcApc: WritePlcApc = (input, options) => {
  const checked = validatePlcApc(input);
  if (!checked.ok) return err(checked.error);
  const model = checked.value;
  if (!DateTime.test(options.writtenAt)) {
    return failed('invalidDateTime', 'writtenAt must be an ISO 8601 date time with time zone');
  }
  const w = new ApcWriter();
  const header = (name: string, text: string): void => {
    w.leaf(name, '', text);
  };
  try {
    const planned = plan(model);
    w.lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    const root =
      attr('FileName', options.fileName) +
      attr('SchemaVersion', PlcApcNames.caexSchemaVersion) +
      attr('xsi:noNamespaceSchemaLocation', Caex2SchemaLocation) +
      attr('xmlns:xsi', XsiNamespace);
    w.block('CAEXFile', root, () => {
      w.leaf('AdditionalInformation', attr('AutomationMLVersion', PlcApcNames.automationMlVersion));
      w.block('AdditionalInformation', attr('DocumentVersions', 'Recommendations'), () => {
        w.leaf(
          'Document',
          attr('DocumentIdentifier', PlcApcNames.documentIdentifier) +
            attr('Version', PlcApcNames.version),
        );
      });
      w.block('AdditionalInformation', '', () => {
        w.block('WriterHeader', '', () => {
          header('WriterName', 'ECAD Studio');
          header('WriterID', WriterId);
          header('WriterVendor', 'ECAD Studio');
          header('WriterVendorURL', '');
          header('WriterVersion', options.appVersion);
          header('WriterRelease', options.appVersion);
          header('LastWritingDateTime', options.writtenAt);
          header('WriterProjectTitle', model.projectName);
          header('WriterProjectID', id(['project', model.projectName]));
        });
      });
      w.leaf(
        'ExternalReference',
        attr('Path', PlcApcNames.libraryFile) + attr('Alias', LibraryAlias),
      );
      w.block('InstanceHierarchy', attr('Name', PlcApcNames.instanceHierarchy), () => {
        w.element(model.projectName, ApcRoles.project, ['project', model.projectName], () => {
          const subnetEnds = model.subnets.map((subnet) => {
            const path: Path = ['subnet', subnet.name];
            const elementId = w.element(subnet.name, ApcRoles.subnet, path, () => {
              w.attribute('Type', subnet.type);
              w.interface('LogicalEndPoint', ApcInterfaces.logicalEndPoint, ['end', ...path]);
            });
            return partner(elementId, 'LogicalEndPoint');
          });
          const channelLinks: Link[] = [];
          const places = new Map<string, string>();
          for (const device of model.devices) {
            writeDevice(w, model, device, planned, channelLinks, places);
          }

          // Verbindungen: Symbol ↔ Kanal, Teilnehmer ↔ Netz (in Teilnehmerreihenfolge), E/A-System.
          let count = 0;
          const link = (a: string, b: string): void => {
            w.leaf(
              'InternalLink',
              attr('Name', `Link_${String(++count)}`) +
                attr('RefPartnerSideA', a) +
                attr('RefPartnerSideB', b),
            );
          };
          for (const { moduleKey, channel, tag } of channelLinks) {
            link(partner(places.get(moduleKey) ?? '', channel), tag);
          }
          model.subnets.forEach((subnet, i) => {
            for (const node of subnet.nodes) {
              const port = planned.ports.get(node.moduleKey)?.find((p) => p.subnet === i);
              link(port?.nodeEndpoint ?? '', subnetEnds[i] ?? '');
            }
          });
          for (const ports of planned.ports.values()) {
            for (const port of ports) {
              if (port.master !== null) link(port.endpoint, port.master.ioEndpoint);
            }
          }
        });
      });
    });
  } catch (e) {
    if (e instanceof InvalidXmlChar) {
      return failed('invalidXmlChar', 'text contains a character that XML cannot represent');
    }
    if (e instanceof Unrepresentable) {
      return failed(e.reason, 'the model cannot be expressed according to AR APC');
    }
    throw e;
  }
  const bytes = encodeUtf8(`${w.lines.join('\n')}\n`);
  if (bytes.length > PlcExchangeLimits.maxFileBytes) {
    return failed('fileTooLarge', 'AML exceeds the import limit');
  }
  return ok(bytes);
};
