import type { NewPageObject } from '@ecad/core';

export type { DrawCommand, Point, ResolvedStroke, Vec2 } from '@ecad/core/contracts';

/** Eingabe für `createObjects` (Layer und z setzt der Command). */
export type NewPageObjectInput = NewPageObject;
