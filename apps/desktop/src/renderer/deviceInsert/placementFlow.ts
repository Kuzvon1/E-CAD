import type { DocumentState, EntityId, SymbolCatalog } from '@ecad/core/contracts';
import type { ArticlePlacement, PlacementRequest } from '../editor/EditorController';
import { deviceFunctions, type FunctionStep } from './functionSteps';

/** Was die Folge aus der Oberfläche braucht. */
export interface FlowContext {
  readonly getState: () => DocumentState | null;
  readonly catalog: SymbolCatalog;
  readonly label: (step: FunctionStep) => string;
  /** Alles Zeichenbare ist gesetzt; `undrawable` Funktionen haben kein Schaltzeichen. */
  readonly onFinished: (undrawable: number) => void;
  /** Die gewählte Funktion ist inzwischen gezeichnet, oder das Gerät fehlt. */
  readonly onNotFree: () => void;
}

/** Betriebsmittel, an dem die Folge hängt; über das gesetzte Symbol, falls es umgehängt wird. */
type Anchor = { readonly deviceId: EntityId } | { readonly objectId: EntityId };

function deviceOf(state: DocumentState, anchor: Anchor): EntityId | null {
  if ('deviceId' in anchor) return anchor.deviceId;
  const object = state.pageObjects.get(anchor.objectId);
  return object?.kind === 'symbol' ? object.deviceId : null;
}

/** Nächste freie Funktion des Geräts, danach die übrigen; `null`, wenn keine zeichenbare mehr frei ist. */
function remaining(ctx: FlowContext, anchor: Anchor): PlacementRequest | null {
  const state = ctx.getState();
  const deviceId = state === null ? null : deviceOf(state, anchor);
  if (state === null || deviceId === null || !state.devices.has(deviceId)) return null;
  // Artikel inzwischen entfernt: nichts zu setzen, aber auch nichts fertig gezeichnet.
  const steps = deviceFunctions(state, deviceId, ctx.catalog)?.steps;
  if (steps === undefined) return null;
  const drawable = steps.flatMap((step) =>
    step.symbol === null ? [] : [{ step, symbol: step.symbol }],
  );
  const [first] = drawable;
  if (first === undefined) {
    ctx.onFinished(steps.length);
    return null;
  }
  return {
    source: first.symbol.source,
    previewNames: first.symbol.connectionNames,
    device: { type: 'existing', deviceId },
    preferredFunctions: first.step.poleKeys,
    sequence: {
      label: ctx.label(first.step),
      count: drawable.length,
      current: () => remaining(ctx, anchor),
      next: (objectId) => remaining(ctx, { objectId }),
    },
  };
}

/** Neues Gerät: Hauptsymbol am Zeiger, nach dem Absetzen die übrigen Funktionen. */
export function newDeviceRequest(
  ctx: FlowContext,
  article: ArticlePlacement,
  main: FunctionStep,
  count: number,
): PlacementRequest | null {
  if (main.symbol === null) return null;
  return {
    source: main.symbol.source,
    previewNames: main.symbol.connectionNames,
    device: { type: 'new' },
    article,
    sequence: {
      label: ctx.label(main),
      count,
      next: (objectId) => remaining(ctx, { objectId }),
    },
  };
}

/** Freie Funktionen eines vorhandenen Geräts der Reihe nach. */
export const remainingRequest = (ctx: FlowContext, deviceId: EntityId): PlacementRequest | null =>
  remaining(ctx, { deviceId });

/** Genau diese eine Funktion, nie eine andere (Ziehen und Eingabetaste in der Geräteliste). */
export function singleRequest(
  ctx: FlowContext,
  deviceId: EntityId,
  key: string,
): PlacementRequest | null {
  const state = ctx.getState();
  const steps = state === null ? undefined : deviceFunctions(state, deviceId, ctx.catalog)?.steps;
  const step = steps?.find((s) => s.key === key);
  if (step === undefined || step.symbol === null) {
    ctx.onNotFree();
    return null;
  }
  return {
    source: step.symbol.source,
    previewNames: step.symbol.connectionNames,
    device: { type: 'existing', deviceId },
    preferredFunctions: step.poleKeys,
    sequence: {
      label: ctx.label(step),
      count: 1,
      current: () => singleRequest(ctx, deviceId, key),
      next: () => null,
    },
  };
}
