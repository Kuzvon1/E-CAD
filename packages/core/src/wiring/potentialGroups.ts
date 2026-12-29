import type { ConductingNet, PotentialKey } from '../contracts/placementWiring';

/**
 * Potenzialregel beim automatischen Verbinden, Einsetzen und Schließen (ADR 0083, M13).
 *
 * Zwei Ebenen: **Netze** (leitend verbunden) und **Leiter** (Netze, die über Schaltglieder in irgendeiner
 * Schaltstellung zusammenkommen). Eine neue Verbindung zwischen zwei verschiedenen Netzen ist erlaubt, wenn
 * - die beiden Netze zusammen höchstens ein direktes Potenzial haben UND
 * - ihre Leiter zusammen höchstens ein Potenzial haben, oder es verschiedene Leiter sind und einer davon gar
 *   keines hat.
 * Dann entsteht in keiner Schaltstellung eine Verbindung zweier Potenziale, die es vorher nicht gab: Ein Weg
 * über die neue Verbindung müsste auf beiden Seiten ein Potenzial finden.
 */

class Sets {
  private readonly parent = new Map<string, string>();
  private readonly potentials = new Map<string, ReadonlySet<PotentialKey>>();

  has(key: string): boolean {
    return this.parent.has(key);
  }

  add(key: string, potentials: Iterable<PotentialKey>): void {
    if (this.parent.has(key)) return;
    this.parent.set(key, key);
    this.potentials.set(key, new Set(potentials));
  }

  find(key: string): string {
    let k = key;
    for (let p = this.parent.get(k); p !== undefined && p !== k; p = this.parent.get(k)) k = p;
    return k;
  }

  of(key: string): ReadonlySet<PotentialKey> {
    return this.potentials.get(this.find(key)) ?? new Set();
  }

  union(a: string, b: string): void {
    const x = this.find(a);
    const y = this.find(b);
    if (x === y) return;
    this.potentials.set(x, new Set([...this.of(x), ...this.of(y)]));
    this.parent.set(y, x);
  }
}

const together = (a: ReadonlySet<PotentialKey>, b: ReadonlySet<PotentialKey>): number =>
  new Set([...a, ...b]).size;

export class PotentialGroups {
  private readonly nets = new Sets();
  private readonly conductors = new Sets();
  /** Leiter je Netzknoten. */
  private readonly conductorKeys = new Map<string, string>();

  has(key: string): boolean {
    return this.nets.has(key);
  }

  /** Ein Netz, das es schon gibt, samt seinem Leiter. */
  add(net: ConductingNet): string {
    if (!this.nets.has(net.key)) {
      this.nets.add(net.key, net.potentials);
      const conductor = `C ${net.conductor.key}`;
      this.conductors.add(conductor, net.conductor.potentials);
      this.conductorKeys.set(net.key, conductor);
    }
    return net.key;
  }

  /** Ein Netz, das noch mit nichts verbunden ist. */
  addFresh(key: string): string {
    if (!this.nets.has(key)) {
      this.nets.add(key, []);
      this.conductors.add(`C ${key}`, []);
      this.conductorKeys.set(key, `C ${key}`);
    }
    return key;
  }

  private conductorOf(key: string): string {
    return this.conductorKeys.get(key) ?? `C ${key}`;
  }

  /** Ein Schaltglied zwischen zwei Netzen: derselbe Leiter, aber nicht dasselbe Netz. */
  switchBetween(a: string, b: string): void {
    this.conductors.union(this.conductorOf(a), this.conductorOf(b));
  }

  /** Verbindet ohne Prüfung, was elektrisch schon eins ist bzw. durch Auftrennen aus einem Netz entsteht. */
  link(a: string, b: string): void {
    this.switchBetween(a, b);
    this.nets.union(a, b);
  }

  /**
   * Ein vorhandenes Schaltglied dauerhaft schließen: erlaubt, solange das Netz nicht zwei direkte Potenziale
   * bekommt.
   */
  close(a: string, b: string): boolean {
    if (this.nets.find(a) !== this.nets.find(b)) {
      if (together(this.nets.of(a), this.nets.of(b)) > 1) return false;
      this.link(a, b);
    }
    return true;
  }

  /** Neue Verbindung zweier Netze, sofern die Regel oben sie erlaubt. */
  join(a: string, b: string): boolean {
    if (this.nets.find(a) === this.nets.find(b)) return true;
    if (together(this.nets.of(a), this.nets.of(b)) > 1) return false;
    const x = this.conductorOf(a);
    const y = this.conductorOf(b);
    const left = this.conductors.of(x);
    const right = this.conductors.of(y);
    if (together(left, right) > 1) {
      const apart = this.conductors.find(x) !== this.conductors.find(y);
      if (!apart || (left.size > 0 && right.size > 0)) return false;
    }
    this.link(a, b);
    return true;
  }
}
