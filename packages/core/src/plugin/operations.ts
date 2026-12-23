/**
 * Contract `ValidatePluginOperations`: Form, Werte und Obergrenzen. Was vom Dokument abhängt (bekannte IDs, doppelte
 * Kennzeichen, gesperrte Layer), prüft erst der Command.
 */
import { DeviceLimits } from '../contracts/device';
import { PageKinds, PageLimits, PageObjectLimits } from '../contracts/document';
import { CoordLimits } from '../contracts/geometry';
import { MacroLimits } from '../contracts/macro';
import { PluginLimits, type ValidatePluginOperations } from '../contracts/plugin';
import type { PluginOperation, PluginPoint } from '../contracts/pluginApi';
import { WireColorPattern, WireLimits } from '../contracts/wiring';
import { PluginInputLimits as Limits } from './limits';
import { finite, parsePluginInput, reject, type InputReader } from './read';

const productCodePattern = new RegExp(DeviceLimits.productCodePattern);
const propertyKeyPattern = new RegExp(DeviceLimits.propertyKeyPattern);
const numberPattern = new RegExp(WireLimits.numberPattern);
const colorPattern = new RegExp(WireColorPattern);
const macroKeyPattern = new RegExp(MacroLimits.placeholderKeyPattern);

/** Die Felder sind `?:`; `undefined` darf im Ergebnis nicht als eigenes Feld stehen. */
function defined<T extends object>(o: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}

function operationReader(r: InputReader): (raw: unknown, field: string) => PluginOperation {
  const refs = new Set<string>();
  let deletedIds = 0;
  let macros = 0;

  /** ID oder `$ref` eines früheren Schritts; damit sind unbekannte und zyklische Bezüge ausgeschlossen. */
  const target = (v: unknown, field: string): string => {
    const id = r.text(v, field, Limits.idMaxLength, 1);
    if (id.startsWith('$') && !refs.has(id.slice(1))) reject(field);
    return id;
  };
  const newRef = (v: unknown, field: string): string | undefined => {
    if (v === undefined) return undefined;
    const ref = r.text(v, field, Limits.idMaxLength, 1);
    if (!Limits.refPattern.test(ref) || refs.has(ref)) reject(field);
    refs.add(ref);
    return ref;
  };
  const optionalText = (v: unknown, field: string, max: number): string | undefined =>
    v === undefined ? undefined : r.text(v, field, max);
  const title = (v: unknown, field: string): string => r.text(v, field, PageLimits.titleMaxLength);
  const content = (v: unknown, field: string): string =>
    r.text(v, field, PageObjectLimits.maxTextLength, 1);
  const position = (v: unknown, field: string): PluginPoint => {
    const p = r.object(v, field, ['x', 'y']);
    const at = (key: string): number =>
      Math.round(finite(p[key], `${field}.${key}`, CoordLimits.min, CoordLimits.max)) + 0;
    return { x: at('x'), y: at('y') };
  };

  return (raw, field) => {
    const type = (raw as { type?: unknown } | null | undefined)?.type;
    const fields = (required: readonly string[], optional: readonly string[] = []) =>
      r.object(raw, field, ['type', ...required], optional);
    const at = (key: string): string => `${field}.${key}`;

    switch (type) {
      case 'updateDevice': {
        const o = fields(['id'], ['productCode', 'description', 'properties']);
        const productCode = optionalText(
          o['productCode'],
          at('productCode'),
          DeviceLimits.productCodeMaxLength,
        );
        if (productCode !== undefined && !productCodePattern.test(productCode)) {
          reject(at('productCode'));
        }
        let properties: Record<string, string> | undefined;
        if (o['properties'] !== undefined) {
          properties = Object.fromEntries(
            r
              .entries(o['properties'], at('properties'), DeviceLimits.maxProperties)
              .map(([key, value]) => {
                const path = at(`properties.${key}`);
                if (!propertyKeyPattern.test(r.text(key, path, 40))) reject(path);
                return [key, r.text(value, path, DeviceLimits.propertyValueMaxLength)];
              }),
          );
        }
        return defined({
          type,
          id: target(o['id'], at('id')),
          productCode,
          description: optionalText(
            o['description'],
            at('description'),
            DeviceLimits.descriptionMaxLength,
          ),
          properties,
        });
      }
      case 'updateWire': {
        const o = fields(['id'], ['number', 'crossSection', 'color']);
        const number = optionalText(o['number'], at('number'), WireLimits.numberMaxLength);
        if (number !== undefined && !numberPattern.test(number)) reject(at('number'));
        let crossSection: number | null | undefined;
        if (o['crossSection'] === null) crossSection = null;
        else if (o['crossSection'] !== undefined) {
          // mm²; im Modell 1/1000 mm²
          crossSection = finite(
            o['crossSection'],
            at('crossSection'),
            0.001,
            WireLimits.maxCrossSection / 1_000,
          );
        }
        let color: string | null | undefined;
        if (o['color'] === null) color = null;
        else if (o['color'] !== undefined) {
          color = r.text(o['color'], at('color'), 4);
          if (!colorPattern.test(color)) reject(at('color'));
        }
        return defined({
          type,
          id: target(o['id'], at('id')),
          number,
          crossSection,
          color,
        });
      }
      case 'updateText': {
        const o = fields(['id', 'content']);
        return {
          type,
          id: target(o['id'], at('id')),
          content: content(o['content'], at('content')),
        };
      }
      case 'updatePage': {
        const o = fields(['id', 'title']);
        return { type, id: target(o['id'], at('id')), title: title(o['title'], at('title')) };
      }
      case 'createPage': {
        const o = fields(['afterPageId', 'title'], ['ref', 'kind']);
        const kind = optionalText(o['kind'], at('kind'), 40);
        if (kind !== undefined && !(PageKinds as readonly string[]).includes(kind)) {
          reject(at('kind'));
        }
        const afterPageId = target(o['afterPageId'], at('afterPageId'));
        return defined({
          type,
          ref: newRef(o['ref'], at('ref')),
          afterPageId,
          kind,
          title: title(o['title'], at('title')),
        });
      }
      case 'createText': {
        const o = fields(['pageId', 'position', 'content'], ['height']);
        return defined({
          type,
          pageId: target(o['pageId'], at('pageId')),
          position: position(o['position'], at('position')),
          content: content(o['content'], at('content')),
          height:
            o['height'] === undefined
              ? undefined
              : Math.round(
                  finite(
                    o['height'],
                    at('height'),
                    PageObjectLimits.minTextHeight,
                    PageObjectLimits.maxTextHeight,
                  ),
                ),
        });
      }
      case 'insertMacro': {
        const o = fields(['macroId', 'pageId', 'position'], ['valueSet', 'values']);
        if (++macros > Limits.maxMacrosPerEdit) reject(at('type'), 'pluginLimit');
        let values: Record<string, string> | undefined;
        if (o['values'] !== undefined) {
          values = Object.fromEntries(
            r
              .entries(o['values'], at('values'), MacroLimits.maxPlaceholders)
              .map(([key, value]) => {
                const path = at(`values.${key}`);
                if (!macroKeyPattern.test(r.text(key, path, 40))) reject(path);
                return [key, r.text(value, path, MacroLimits.valueMaxLength)];
              }),
          );
        }
        return defined({
          type,
          macroId: r.text(o['macroId'], at('macroId'), Limits.idMaxLength, 1),
          pageId: target(o['pageId'], at('pageId')),
          position: position(o['position'], at('position')),
          valueSet: optionalText(o['valueSet'], at('valueSet'), MacroLimits.labelMaxLength),
          values,
        });
      }
      case 'deleteObjects': {
        const o = fields(['ids']);
        const ids = r.array(o['ids'], at('ids'), PluginLimits.maxOperationsPerEdit);
        deletedIds += ids.length;
        if (deletedIds > PluginLimits.maxOperationsPerEdit) reject(at('ids'), 'pluginLimit');
        return { type, ids: ids.map((id, i) => target(id, at(`ids[${String(i)}]`))) };
      }
      default:
        return reject(at('type'));
    }
  };
}

export function readOperations(r: InputReader, raw: unknown): readonly PluginOperation[] {
  const list = r.array(raw, 'operations', PluginLimits.maxOperationsPerEdit);
  const read = operationReader(r);
  return list.map((op, i) => read(op, `operations[${String(i)}]`));
}

export const validatePluginOperations: ValidatePluginOperations = (raw) =>
  parsePluginInput((r) => readOperations(r, raw));
