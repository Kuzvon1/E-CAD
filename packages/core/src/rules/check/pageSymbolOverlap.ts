import type { SymbolInstanceObject } from '../../contracts/device';
import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `page.symbolOverlap` (M10): Zwei Symbole einer Seite haben denselben Einfügepunkt oder einen deckungsgleichen
 * Anschlusspunkt. Berührende Anschlüsse sind keine Verbindung, sehen aber so aus (vgl. IEC 61082, eindeutige
 * Darstellung). Reine Grafiksymbole und Schirme bleiben außen vor. Sprungziel ist das in Zeichenreihenfolge
 * spätere Symbol; eine Meldung je überdeckendem Symbol.
 */
export function checkPageSymbolOverlap(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const page of ctx.checkedPages) {
    const origins = new Map<string, SymbolInstanceObject>();
    const pins = new Map<string, SymbolInstanceObject>();
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'symbol') continue;
      const def = ctx.state.projectSymbols.get(o.symbolId)?.definition;
      if (def === undefined || def.functionKind === 'graphic' || def.functionKind === 'shield')
        continue;
      const origin = `${String(o.position.x)},${String(o.position.y)}`;
      let other = origins.get(origin);
      const own: string[] = [];
      for (const c of def.connections) {
        const p = ctx.pinPosition(o, c.id);
        if (p === undefined) continue;
        const key = `${String(p.x)},${String(p.y)}`;
        other ??= pins.get(key);
        own.push(key);
      }
      if (!origins.has(origin)) origins.set(origin, o);
      for (const key of own) if (!pins.has(key)) pins.set(key, o);
      if (other === undefined) continue;
      const label = (s: SymbolInstanceObject): string =>
        ctx.instanceDesignation(s) ||
        (ctx.state.projectSymbols.get(s.symbolId)?.definition.key ?? '');
      out.push({
        params: { devices: `${label(other)}, ${label(o)}` },
        targets: [objectTarget(o), objectTarget(other)],
        pageIds: [page.id],
      });
    }
  }
  return out;
}
