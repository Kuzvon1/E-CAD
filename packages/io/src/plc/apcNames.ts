/**
 * Klassenpfade der AR APC 1.4.0, abgeleitet aus `PlcApcNames` (ADR 0057). Nur Bezeichnungen; die
 * Bibliotheksdatei selbst liegt ECAD Studio nicht bei (Auflage des AutomationML e. V.).
 */
import { PlcApcNames } from '@ecad/core';

export const role = (name: string): string => `${PlcApcNames.roleClassLib}/${name}`;
export const ethernetRole = (name: string): string => `${PlcApcNames.ethernetRoleClassLib}/${name}`;

export const ApcRoles = {
  project: 'AutomationProject',
  folder: 'DeviceUserFolder',
  subnet: 'Subnet',
  device: 'Device',
  deviceItem: 'DeviceItem',
  tagTable: 'TagTable',
  tagFolder: 'TagUserFolder',
  complexTag: 'ComplexTag',
  node: 'Node',
  communicationInterface: 'CommunicationInterface',
  ioSystem: 'IoSystem',
  communicationPort: 'CommunicationPort',
  powerPort: 'PowerPort',
  sensorPort: 'SensorPort',
} as const;

export const ApcInterfaces = {
  tag: `${PlcApcNames.interfaceClassLib}/Tag`,
  channel: `${PlcApcNames.interfaceClassLib}/Channel`,
  logicalEndPoint: 'CommunicationInterfaceClassLib/LogicalEndPoint',
} as const;

export const NodeEthernetRole = ethernetRole('NodeEthernet');

/** Schreibweisen der Werte. Der Leser vergleicht ohne Groß-/Kleinschreibung. */
export const IoTypeText = { input: 'Input', output: 'Output' } as const;
export const ChannelTypeText = { digital: 'Digital', analog: 'Analog' } as const;
export const ItemTypeText = { cpu: 'CPU', headModule: 'HeadModule' } as const;

/** Alias des Verweises auf die Bibliotheksdatei; Klassenpfade nennen ihn nie (AR APC 5.2.8). */
export const LibraryAlias = 'ARAPC';

export const Caex2SchemaLocation = 'CAEX_ClassModel_V2.15.xsd';
export const XsiNamespace = 'http://www.w3.org/2001/XMLSchema-instance';

/** Kennung des Schreibprogramms im Kopf. Nie ändern. */
export const WriterId = 'ecad-studio';
