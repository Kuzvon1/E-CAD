/**
 * Bilddaten der Auswahl für „Als Makro speichern“ (M15): Die Makrodatei trägt ihre Bilder selbst, die Daten liegen
 * beim Projekt in Main.
 */
import { useEffect, useMemo, useState } from 'react';
import { collectImageRefs } from '@ecad/core';
import type { DocumentState, EcadError, EntityId, ImageAsset } from '@ecad/core/contracts';

export function useMacroImages(
  state: DocumentState,
  objectIds: readonly EntityId[],
  describe: (error: EcadError) => string,
): { readonly assets: readonly ImageAsset[] | null; readonly error: string | null } {
  const hashes = useMemo(
    () =>
      collectImageRefs({
        pageObjects: objectIds.flatMap((id) => state.pageObjects.get(id) ?? []),
        titleBlockTemplates: [],
      })
        .map((r) => r.hash)
        .join(' '),
    [state, objectIds],
  );
  const [loaded, setLoaded] = useState<{
    readonly hashes: string;
    readonly assets: readonly ImageAsset[] | null;
    readonly error: string | null;
  } | null>(null);
  useEffect(() => {
    if (hashes === '') return;
    let live = true;
    void window.ecad.images.getImages({ hashes: hashes.split(' ') }).then((result) => {
      if (!live) return;
      setLoaded(
        result.ok
          ? { hashes, assets: result.value, error: null }
          : { hashes, assets: null, error: describe(result.error) },
      );
    });
    return () => {
      live = false;
    };
  }, [hashes, describe]);
  const none = useMemo(() => ({ assets: [], error: null }), []);
  if (hashes === '') return none;
  return loaded?.hashes === hashes ? loaded : { assets: null, error: null };
}
