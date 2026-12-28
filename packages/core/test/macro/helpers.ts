import {
  buildNetlist,
  computeConnectivity,
  createDeviceDesignationFormatter,
  insertMacro,
  plcCommandFactories,
  validateMacroFile,
  type DocumentEditor,
  type DocumentState,
  type EntityId,
  type InsertMacroOptions,
  type Macro,
} from '../../src/index';
import { builtinLibraries } from '../../../symbols/src/index';
import { def, must } from '../helpers';
import fixtureText from '../fixtures/m11/macros/motorabgang.ecadmacro.json?raw';
import { newEditor, pageOf } from './motorFeeder';

/** Die Fixture, wie der Import sie liest. */
export function motorMacro(): Macro {
  return must(validateMacroFile(JSON.parse(fixtureText), { unknownFields: 'reject' })).file.macro;
}

export interface Target {
  readonly editor: DocumentEditor;
  readonly pageId: EntityId;
  /** SPS-Baugruppe -A1 mit digitalen Ausgängen. */
  readonly moduleId: EntityId;
}

/** Leeres Projekt mit einer Seite und der Baugruppe -A1. */
export function targetProject(channels = 4): Target {
  const editor = newEditor('target');
  const pageId = pageOf(editor, 'Ziel');
  must(
    editor.execute(
      plcCommandFactories.createModule({
        device: { functionNodeId: null, locationNodeId: null, productCode: 'A1' },
        stationId: null,
        rack: 0,
        slot: 1,
        typeLabel: 'Digitalausgabe',
        channels: Array.from({ length: channels }, (_, i) => ({
          name: `DO${String(i)}`,
          signalType: 'digitalOutput' as const,
          address: { byte: 0, bit: i },
          tagName: '',
          comment: '',
          signal: '',
          terminals: [`Q${String(i)}`],
        })),
      }),
    ),
  );
  return { editor, pageId, moduleId: def([...editor.getState().plcModules.keys()][0]) };
}

/** Fügt das Makro ein; `column` 0, 1, … verschiebt um je 200 mm. */
export function insert(
  target: Target,
  macro: Macro,
  column = 0,
  extra: Partial<InsertMacroOptions> = {},
): void {
  must(target.editor.execute(insertMacro(macro, optionsFor(target, macro, column, extra))));
}

export function optionsFor(
  target: Target,
  macro: Macro,
  column = 0,
  extra: Partial<InsertMacroOptions> = {},
): InsertMacroOptions {
  return {
    targetPageId: target.pageId,
    position: { x: macro.content.anchor.x + column * 20_000, y: macro.content.anchor.y },
    values: {},
    builtinLibraries,
    ...extra,
  };
}

export interface NetSummary {
  readonly pins: readonly string[];
  readonly links: readonly string[];
}

export function sortNets(nets: readonly NetSummary[]): string[] {
  return nets.map((n) => JSON.stringify([[...n.pins].sort(), [...n.links].sort()])).sort();
}

/** Netzliste als Anschlüsse und Verbinder je Netz. */
export function netsOf(state: DocumentState): string[] {
  const file = buildNetlist({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  });
  return sortNets(
    file.nets.map((net) => ({
      pins: net.nodes.map((n) => `${n.device}:${n.connection}`),
      links: net.links.map(
        (l) => `${l.type === 'potentialConnector' ? 'potential' : 'continuation'} ${l.name}`,
      ),
    })),
  );
}
