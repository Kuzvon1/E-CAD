/** AutomationML-Schreiber (CAEX 3.0, Contract `WritePlcAml`, ADR 0042). */
import type { PlcExchangeDesignation, WritePlcAml } from '@ecad/core';
import { PlcAmlNames, PlcExchangeLimits, ecadError, err, ok } from '@ecad/core';
import { encodeUtf8 } from '../bytes';
import {
  BaseLibAlias,
  BaseLibFile,
  CaexNamespace,
  RoleBaseClasses,
  SuperiorStandardVersion,
  rolePath,
} from './amlNames';
import { validatePlcExchange } from './coreDeps';
import { formatExchangeDesignation } from './designation';
import { uuidFromPath } from './uuid';

/** Nicht in XML 1.0 darstellbar (Steuerzeichen, einzelne Surrogate, U+FFFE/U+FFFF). */
// eslint-disable-next-line no-control-regex
const NonXmlChar = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u;

class InvalidXmlChar extends Error {}

const Entities: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\t': '&#9;',
  '\n': '&#10;',
  '\r': '&#13;',
};

function escape(value: string, attribute: boolean): string {
  if (NonXmlChar.test(value)) throw new InvalidXmlChar(value);
  return value.replace(attribute ? /[&<>"\t\n\r]/g : /[&<>\r]/g, (c) => Entities[c] ?? c);
}

const attr = (name: string, value: string): string => ` ${name}="${escape(value, true)}"`;

class Writer {
  readonly lines: string[] = [];
  private depth = 0;

  leaf(name: string, attributes = '', text?: string): void {
    const pad = '  '.repeat(this.depth);
    this.lines.push(
      text === undefined || text === ''
        ? `${pad}<${name}${attributes}/>`
        : `${pad}<${name}${attributes}>${escape(text, false)}</${name}>`,
    );
  }

  block(name: string, attributes: string, body: () => void): void {
    const pad = '  '.repeat(this.depth);
    this.lines.push(`${pad}<${name}${attributes}>`);
    this.depth++;
    body();
    this.depth--;
    this.lines.push(`${pad}</${name}>`);
  }

  value(name: string, text: string, type = 'xs:string'): void {
    this.block('Attribute', attr('Name', name) + attr('AttributeDataType', type), () => {
      this.leaf('Value', '', text);
    });
  }

  /** Liste als nummerierte Unterattribute `1`, `2`, …. */
  list(name: string, items: readonly string[]): void {
    if (items.length === 0) {
      this.leaf('Attribute', attr('Name', name));
      return;
    }
    this.block('Attribute', attr('Name', name), () => {
      items.forEach((item, i) => {
        this.value(String(i + 1), item);
      });
    });
  }

  designation(d: PlcExchangeDesignation): void {
    this.list('FunctionCodes', d.functionCodes);
    this.list('LocationCodes', d.locationCodes);
    this.value('ProductCode', d.productCode);
  }

  element(name: string, role: string, path: readonly string[], body: () => void): void {
    this.block('InternalElement', attr('Name', name) + attr('ID', uuidFromPath(path)), () => {
      body();
      this.leaf('RoleRequirements', attr('RefBaseRoleClassPath', rolePath(role)));
    });
  }
}

const DateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const failed = (reason: string, detail: string) =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

export const writePlcAml: WritePlcAml = (model, options) => {
  const checked = validatePlcExchange(model);
  if (!checked.ok) return err(checked.error);
  if (!DateTime.test(options.writtenAt)) {
    return failed('invalidDateTime', 'writtenAt must be an ISO 8601 date time with time zone');
  }
  const { roles } = PlcAmlNames;
  const w = new Writer();

  const modules = (station: string, list: (typeof model.stations)[number]['modules']): void => {
    for (const module of list) {
      const designation = formatExchangeDesignation(module.designation);
      const path = ['module', station, designation];
      w.element(designation, roles.module, path, () => {
        w.designation(module.designation);
        if (module.description !== undefined) w.value('Description', module.description);
        if (module.typeLabel !== undefined) w.value('TypeLabel', module.typeLabel);
        w.value('Rack', String(module.rack), 'xs:integer');
        w.value('Slot', String(module.slot), 'xs:integer');
        for (const c of module.channels) {
          w.element(c.name, roles.channel, ['channel', station, designation, c.name], () => {
            w.value('SignalType', c.signalType);
            if (c.address !== null) {
              w.value('Byte', String(c.address.byte), 'xs:integer');
              if (c.address.bit !== null) w.value('Bit', String(c.address.bit), 'xs:integer');
            }
            w.value('TagName', c.tagName);
            w.value('Comment', c.comment);
            w.value('Signal', c.signal);
            w.list('Terminals', c.terminals);
          });
        }
      });
    }
  };

  try {
    w.lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    const root =
      attr('xmlns', CaexNamespace) +
      attr('SchemaVersion', PlcAmlNames.caexSchemaVersion) +
      attr('FileName', options.fileName);
    w.block('CAEXFile', root, () => {
      w.leaf('SuperiorStandardVersion', '', SuperiorStandardVersion);
      w.leaf(
        'SourceDocumentInformation',
        attr('OriginName', 'ECAD Studio') +
          attr('OriginID', 'ecad-studio') +
          attr('OriginVersion', options.appVersion) +
          attr('LastWritingDateTime', options.writtenAt),
      );
      w.leaf('ExternalReference', attr('Path', BaseLibFile) + attr('Alias', BaseLibAlias));
      w.block('InstanceHierarchy', attr('Name', PlcAmlNames.instanceHierarchy), () => {
        for (const station of model.stations) {
          // Baugruppen ohne Station stehen direkt unter der Hierarchie.
          if (station.name === '') {
            modules('', station.modules);
            continue;
          }
          w.element(station.name, roles.station, ['station', station.name], () => {
            if (station.description !== undefined) w.value('Description', station.description);
            if (station.controller !== null) w.value('Controller', station.controller);
            modules(station.name, station.modules);
          });
        }
        for (const network of model.networks ?? []) {
          w.element(network.name, roles.network, ['network', network.name], () => {
            w.value('Protocol', network.protocol);
            w.value('Description', network.description);
            for (const node of network.nodes) {
              const designation = formatExchangeDesignation(node.designation);
              w.element(designation, roles.networkNode, ['node', network.name, designation], () => {
                w.designation(node.designation);
                w.value('Address', node.address);
                w.value('NodeName', node.nodeName);
              });
            }
          });
        }
      });
      w.block('RoleClassLib', attr('Name', PlcAmlNames.roleClassLib), () => {
        w.leaf('Version', '', PlcAmlNames.roleClassLibVersion);
        for (const [name, base] of RoleBaseClasses) {
          w.leaf('RoleClass', attr('Name', name) + attr('RefBaseClassPath', base));
        }
      });
    });
  } catch (e) {
    if (e instanceof InvalidXmlChar) {
      return failed('invalidXmlChar', 'text contains a character that XML cannot represent');
    }
    throw e;
  }
  const bytes = encodeUtf8(`${w.lines.join('\n')}\n`);
  if (bytes.length > PlcExchangeLimits.maxFileBytes) {
    return failed('fileTooLarge', 'AML exceeds the import limit');
  }
  return ok(bytes);
};
