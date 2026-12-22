/**
 * Feste Namen der AML-Datei neben `PlcAmlNames` (ADR 0042, mit Fundstellen). Schreiber und Leser
 * teilen sie; nie ändern, nur ergänzen.
 */
import { PlcAmlNames } from '@ecad/core';

export const CaexNamespace = 'http://www.dke.de/CAEX';
export const SuperiorStandardVersion = 'AutomationML 2.10';

/** Alias der Basisbibliothek; Klassenpfade lauten `<Alias>@<Bibliothek>/<Klasse>/…`. */
export const BaseLibAlias = 'AMLBase';
export const BaseLibFile = 'AutomationMLBaseRoleClassLib.aml';
const BaseRole = `${BaseLibAlias}@AutomationMLBaseRoleClassLib/AutomationMLBaseRole`;

/** Eigene Rolle → Basisklasse. */
export const RoleBaseClasses: readonly (readonly [string, string])[] = [
  [PlcAmlNames.roles.station, `${BaseRole}/Structure/ResourceStructure`],
  [PlcAmlNames.roles.module, `${BaseRole}/Resource`],
  [PlcAmlNames.roles.channel, BaseRole],
  [PlcAmlNames.roles.network, `${BaseRole}/Structure`],
  [PlcAmlNames.roles.networkNode, BaseRole],
];

export const rolePath = (role: string): string => `${PlcAmlNames.roleClassLib}/${role}`;
