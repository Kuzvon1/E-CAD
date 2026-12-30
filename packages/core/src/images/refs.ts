/** Verweise auf Bilder im Dokument (M15, ADR 0094). */
import type { EntityChange } from '../contracts/changes';
import type { CollectImageRefs, ImageRef } from '../contracts/images';

interface WithImage {
  readonly kind: string;
  readonly image?: ImageRef;
}

const isImage = (v: unknown): v is WithImage & { readonly image: ImageRef } =>
  typeof v === 'object' && v !== null && (v as WithImage).kind === 'image';

/** Verweise einer Vorlagendefinition; die Form ist beim Aufrufer nicht garantiert. */
export function templateImageRefs(definition: unknown): ImageRef[] {
  const graphics = (definition as { titleBlock?: { graphics?: unknown } } | null)?.titleBlock
    ?.graphics;
  return Array.isArray(graphics) ? graphics.filter(isImage).map((g) => g.image) : [];
}

const sortedUnique = (refs: Iterable<ImageRef>): ImageRef[] => {
  const byHash = new Map<string, ImageRef>();
  for (const r of refs) byHash.set(r.hash, r);
  return [...byHash.values()].sort((a, b) => (a.hash < b.hash ? -1 : 1));
};

export const collectImageRefs: CollectImageRefs = (source) => {
  const refs: ImageRef[] = [];
  for (const o of source.pageObjects) if (isImage(o)) refs.push(o.image);
  for (const t of source.titleBlockTemplates) refs.push(...templateImageRefs(t.definition));
  return sortedUnique(refs);
};

/**
 * Verweise, die ein ChangeSet neu einführt (in `after`, nicht schon in `before` derselben Änderung). Nur für sie
 * muss die Ablage die Daten prüfen; ein beim Laden fehlendes Bild lässt sich weiter verschieben und löschen.
 */
export function newImageRefs(changes: Iterable<EntityChange>): readonly ImageRef[] {
  const out: ImageRef[] = [];
  for (const c of changes) {
    if (c.after === null) continue;
    if (c.kind === 'pageObject') {
      if (!isImage(c.after)) continue;
      const before = c.before !== null && isImage(c.before) ? c.before.image.hash : null;
      if (c.after.image.hash !== before) out.push(c.after.image);
    } else if (c.kind === 'titleBlockTemplate') {
      const before = new Set(
        c.before === null ? [] : templateImageRefs(c.before.definition).map((r) => r.hash),
      );
      out.push(...templateImageRefs(c.after.definition).filter((r) => !before.has(r.hash)));
    }
  }
  return sortedUnique(out);
}
