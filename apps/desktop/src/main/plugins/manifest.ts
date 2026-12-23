/**
 * `plugin.json` prüfen (Contract plugin.ts, ADR 0068). Streng: unbekannte Felder werden abgelehnt, ein Recht darf
 * nie überlesen werden.
 */
import { ecadError, err, ok } from '@ecad/core';
import {
  PluginApiVersion,
  PluginLimits,
  PluginPermissions,
  type EcadResult,
  type PluginManifest,
  type PluginPermission,
  type ValidatePluginManifest,
} from '@ecad/core/contracts';

const idPattern = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$/;
const IdMaxLength = 100;
/** Gerätenamen unter Windows (auch mit Endung) und die eigene Zustandsdatei im selben Ordner. */
const reservedIds = /^(?:(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?|plugins\.json)$/;
const versionPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const commandIdPattern = /^[A-Za-z][A-Za-z0-9._-]{0,99}$/;
/** Steuerzeichen und Richtungsumkehr: Damit ließe sich der Zustimmungsdialog fälschen. */
const unsafeText =
  // eslint-disable-next-line no-control-regex -- genau diese Zeichen werden abgelehnt
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;

export const isPluginId = (value: string): boolean =>
  value.length <= IdMaxLength && idPattern.test(value) && !reservedIds.test(value);

class Invalid extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

const reject = (reason: string): never => {
  throw new Invalid(reason);
};

function record(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return reject('pluginManifest');
  }
  const keys = Object.keys(value);
  if (keys.length !== fields.length || !fields.every((field) => Object.hasOwn(value, field))) {
    reject('pluginManifestFields');
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, min: number, multiline = false): string {
  if (typeof value !== 'string' || value.length > PluginLimits.textMaxLength) {
    return reject('pluginManifestText');
  }
  const checked = multiline ? value.replaceAll('\n', ' ') : value;
  if (unsafeText.test(checked) || value.trim().length < min) reject('pluginManifestText');
  return value;
}

function compatibleApiVersion(value: unknown): string {
  const wanted = typeof value === 'string' ? versionPattern.exec(value) : null;
  const present = versionPattern.exec(PluginApiVersion);
  if (wanted === null || present === null) return reject('pluginApiVersion');
  if (wanted[1] !== present[1] || Number(wanted[2]) > Number(present[2])) reject('pluginApiVersion');
  return wanted[0];
}

function permissions(value: unknown): PluginPermission[] {
  if (!Array.isArray(value) || value.length > PluginPermissions.length) {
    return reject('pluginPermission');
  }
  const found = value.map(
    (entry) => PluginPermissions.find((known) => known === entry) ?? reject('pluginPermission'),
  );
  if (new Set(found).size !== found.length) reject('pluginPermission');
  return found;
}

function commands(value: unknown): PluginManifest['commands'] {
  if (!Array.isArray(value) || value.length > PluginLimits.maxCommands) {
    return reject('pluginCommands');
  }
  const list = value.map((entry) => {
    const command = record(entry, ['id', 'title']);
    const id = command['id'];
    if (typeof id !== 'string' || !commandIdPattern.test(id)) return reject('pluginCommands');
    return { id, title: text(command['title'], 1) };
  });
  if (new Set(list.map((command) => command.id)).size !== list.length) reject('pluginCommands');
  return list;
}

export const validatePluginManifest: ValidatePluginManifest = (
  raw,
): EcadResult<PluginManifest> => {
  try {
    const m = record(raw, [
      'formatVersion',
      'id',
      'version',
      'apiVersion',
      'name',
      'description',
      'author',
      'permissions',
      'commands',
    ]);
    if (m['formatVersion'] !== 1) reject('pluginFormatVersion');
    const id = m['id'];
    if (typeof id !== 'string' || !isPluginId(id)) return reject('pluginId');
    const version = m['version'];
    if (typeof version !== 'string' || version.length > 100 || !versionPattern.test(version)) {
      return reject('pluginVersion');
    }
    return ok({
      formatVersion: 1,
      id,
      version,
      apiVersion: compatibleApiVersion(m['apiVersion']),
      name: text(m['name'], 1),
      description: text(m['description'], 0, true),
      author: text(m['author'], 0),
      permissions: permissions(m['permissions']),
      commands: commands(m['commands']),
    });
  } catch (cause) {
    if (cause instanceof Invalid) {
      return err(ecadError('VALIDATION_FAILED', { reason: cause.reason }, cause.reason));
    }
    throw cause;
  }
};
