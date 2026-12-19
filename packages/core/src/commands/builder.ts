import type { ChangeSet, EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Device, SymbolInstanceObject } from '../contracts/device';
import type { EntityId, Page, PageObject } from '../contracts/document';
import type { ProjectSymbol } from '../contracts/symbol';
import { canonicalEquals } from '../model/canonical';

type BuilderKind = 'pageObject' | 'device' | 'projectSymbol' | 'page';

interface Entry {
  readonly kind: BuilderKind;
  readonly id: EntityId;
  readonly before: unknown;
  after: unknown;
}

/**
 * Sammelt Änderungen eines Commands als Entwurf über dem Zustand und erzeugt am Ende EIN ChangeSet mit
 * höchstens einer Änderung je (Art, ID). Lesezugriffe sehen den Entwurf (neu angelegte, geänderte und
 * gelöschte Entitäten). Unveränderte Entitäten erzeugen keine Änderung.
 */
export class ChangeBuilder {
  private readonly entries = new Map<string, Entry>();

  constructor(readonly state: DocumentState) {}

  private base(kind: BuilderKind, id: EntityId): unknown {
    switch (kind) {
      case 'pageObject':
        return this.state.pageObjects.get(id) ?? null;
      case 'device':
        return this.state.devices.get(id) ?? null;
      case 'projectSymbol':
        return this.state.projectSymbols.get(id) ?? null;
      case 'page':
        return this.state.pages.get(id) ?? null;
    }
  }

  private read(kind: BuilderKind, id: EntityId): unknown {
    const e = this.entries.get(`${kind}|${id}`);
    return e === undefined ? this.base(kind, id) : e.after;
  }

  private write(kind: BuilderKind, id: EntityId, value: unknown): void {
    const key = `${kind}|${id}`;
    const e = this.entries.get(key);
    if (e === undefined)
      this.entries.set(key, { kind, id, before: this.base(kind, id), after: value });
    else e.after = value;
  }

  object(id: EntityId): PageObject | undefined {
    return (this.read('pageObject', id) as PageObject | null) ?? undefined;
  }
  instance(id: EntityId): SymbolInstanceObject | undefined {
    const o = this.object(id);
    return o?.kind === 'symbol' ? o : undefined;
  }
  putObject(o: PageObject): void {
    this.write('pageObject', o.id, o);
  }
  removeObject(id: EntityId): void {
    this.write('pageObject', id, null);
  }

  device(id: EntityId): Device | undefined {
    return (this.read('device', id) as Device | null) ?? undefined;
  }
  putDevice(d: Device): void {
    this.write('device', d.id, d);
  }
  removeDevice(id: EntityId): void {
    this.write('device', id, null);
  }

  symbol(id: EntityId): ProjectSymbol | undefined {
    return (this.read('projectSymbol', id) as ProjectSymbol | null) ?? undefined;
  }
  putSymbol(s: ProjectSymbol): void {
    this.write('projectSymbol', s.id, s);
  }
  removeSymbol(id: EntityId): void {
    this.write('projectSymbol', id, null);
  }

  page(id: EntityId): Page | undefined {
    return (this.read('page', id) as Page | null) ?? undefined;
  }
  putPage(p: Page): void {
    this.write('page', p.id, p);
  }

  /** Alle Betriebsmittel des Entwurfs (Zustand + Änderungen). */
  allDevices(): Device[] {
    const out: Device[] = [];
    for (const d of this.state.devices.values()) {
      const cur = this.device(d.id);
      if (cur !== undefined) out.push(cur);
    }
    for (const e of this.entries.values()) {
      if (e.kind === 'device' && e.before === null && e.after !== null) out.push(e.after as Device);
    }
    return out;
  }

  /** Alle Symbolinstanzen eines Betriebsmittels im Entwurf (Reihenfolge: Zustand, dann neue). */
  instancesOfDevice(deviceId: EntityId): SymbolInstanceObject[] {
    const out: SymbolInstanceObject[] = [];
    const seen = new Set<EntityId>();
    for (const id of this.state.getDeviceObjectIds(deviceId)) {
      seen.add(id);
      const o = this.instance(id);
      if (o?.deviceId === deviceId) out.push(o);
    }
    for (const e of this.entries.values()) {
      if (e.kind !== 'pageObject' || seen.has(e.id) || e.after === null) continue;
      const o = e.after as PageObject;
      if (o.kind === 'symbol' && o.deviceId === deviceId) out.push(o);
    }
    return out;
  }

  /** Alle Instanzen eines Projektsymbols im Entwurf. */
  instancesOfSymbol(symbolId: EntityId): SymbolInstanceObject[] {
    const out: SymbolInstanceObject[] = [];
    const seen = new Set<EntityId>();
    for (const id of this.state.getSymbolUsage(symbolId)) {
      seen.add(id);
      const o = this.instance(id);
      if (o?.symbolId === symbolId) out.push(o);
    }
    for (const e of this.entries.values()) {
      if (e.kind !== 'pageObject' || seen.has(e.id) || e.after === null) continue;
      const o = e.after as PageObject;
      if (o.kind === 'symbol' && o.symbolId === symbolId) out.push(o);
    }
    return out;
  }

  /** Höchster `z` auf (Seite, Layer) im Entwurf, 0 wenn leer. */
  topZ(pageId: EntityId, layerId: EntityId): number {
    let top = 0;
    for (const id of this.state.getPageObjectIds(pageId)) {
      const o = this.object(id);
      if (o?.pageId === pageId && o.layerId === layerId && o.z > top) top = o.z;
    }
    for (const e of this.entries.values()) {
      if (e.kind !== 'pageObject' || e.before !== null || e.after === null) continue;
      const o = e.after as PageObject;
      if (o.pageId === pageId && o.layerId === layerId && o.z > top) top = o.z;
    }
    return top;
  }

  build(): ChangeSet {
    const changes: EntityChange[] = [];
    for (const e of this.entries.values()) {
      if (e.before === null && e.after === null) continue;
      if (e.before !== null && e.after !== null && canonicalEquals(e.before, e.after)) continue;
      changes.push({
        kind: e.kind,
        id: e.id,
        before: e.before,
        after: e.after,
      } as EntityChange);
    }
    return { changes };
  }
}
