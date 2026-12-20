// Querverweise (M4, ADR 0025–0027): Modell, inkrementelle Engine, Layout, Hit-Test.
export {
  compareLocations,
  computeCrossReferences,
  continuationKey,
  getObjectReferencePoint,
  sameObjectReferences,
} from './model';
export { createCrossReferenceEngine, requiresFullUpdate } from './engine';
export {
  MirrorTextPadding,
  OverflowText,
  contactMirrorColumnWidth,
  contactMirrorEntryText,
  crossReferenceTextSlot,
  hitTestCrossReference,
  layoutCrossReferences,
} from './layout';
export { computeObjectCrossReferences } from './query';
