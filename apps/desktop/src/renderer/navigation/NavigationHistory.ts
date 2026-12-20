import type { Camera, EntityId } from '@ecad/core/contracts';

/** Ein Ort im Projekt: Seite, Kamera und (optional) das dort ausgewählte Objekt. */
export interface NavigationLocation {
  readonly pageId: EntityId;
  readonly camera: Camera;
  readonly objectId: EntityId | null;
}

/** Höchstzahl gemerkter Orte je Richtung. */
export const NavigationHistoryLimit = 50;

const sameLocation = (a: NavigationLocation, b: NavigationLocation): boolean =>
  a.pageId === b.pageId &&
  a.objectId === b.objectId &&
  a.camera.center.x === b.camera.center.x &&
  a.camera.center.y === b.camera.center.y &&
  a.camera.scale === b.camera.scale;

/**
 * Navigationsverlauf Zurück/Vor (M4, wie im Browser): vor jedem Sprung (Querverweis, Navigator,
 * Meldung) merkt sich der Editor den aktuellen Ort. Zurück liefert den letzten Ort und legt den
 * aktuellen auf den Vor-Stapel; ein neuer Sprung leert den Vor-Stapel. Ansichtszustand, nicht im
 * Dokument, nicht undo-fähig. Rein und framework-frei.
 */
export class NavigationHistory {
  #back: NavigationLocation[] = [];
  #forward: NavigationLocation[] = [];

  get canGoBack(): boolean {
    return this.#back.length > 0;
  }

  get canGoForward(): boolean {
    return this.#forward.length > 0;
  }

  get size(): { readonly back: number; readonly forward: number } {
    return { back: this.#back.length, forward: this.#forward.length };
  }

  /** Vor einem Sprung: aktuellen Ort merken, Vor-Stapel leeren. Gleicher Ort wie zuletzt → nur einmal. */
  record(current: NavigationLocation): void {
    const last = this.#back.at(-1);
    if (last === undefined || !sameLocation(last, current)) {
      this.#back.push(current);
      if (this.#back.length > NavigationHistoryLimit) this.#back.shift();
    }
    this.#forward = [];
  }

  /** Zurück: liefert das Ziel (oder `null`) und merkt `current` für Vor. */
  back(current: NavigationLocation): NavigationLocation | null {
    const target = this.#back.pop();
    if (target === undefined) return null;
    this.#forward.push(current);
    if (this.#forward.length > NavigationHistoryLimit) this.#forward.shift();
    return target;
  }

  /** Vor: liefert das Ziel (oder `null`) und merkt `current` für Zurück. */
  forward(current: NavigationLocation): NavigationLocation | null {
    const target = this.#forward.pop();
    if (target === undefined) return null;
    this.#back.push(current);
    if (this.#back.length > NavigationHistoryLimit) this.#back.shift();
    return target;
  }

  /**
   * Entfernt Orte auf nicht mehr vorhandenen Seiten (Seite gelöscht) und vergisst nicht mehr vorhandene
   * Objekte (Ort bleibt, nur ohne Auswahl).
   */
  prune(hasPage: (id: EntityId) => boolean, hasObject: (id: EntityId) => boolean): void {
    const keep = (list: NavigationLocation[]): NavigationLocation[] =>
      list
        .filter((l) => hasPage(l.pageId))
        .map((l) => (l.objectId !== null && !hasObject(l.objectId) ? { ...l, objectId: null } : l));
    this.#back = keep(this.#back);
    this.#forward = keep(this.#forward);
  }

  clear(): void {
    this.#back = [];
    this.#forward = [];
  }
}
