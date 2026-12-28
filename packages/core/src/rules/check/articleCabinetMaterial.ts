import {
  cabinetMaterialArticles,
  cabinetMaterialDemand,
  formatCabinetMaterialProfile,
} from '../../cabinet/material';
import type { CabinetMaterialProfile } from '../../contracts/cabinetMaterial';
import type { CheckContext, Finding } from './context';

/**
 * `article.cabinetMaterial*` (M12, ADR 0078): Schienen und Kanäle ohne Artikel bzw. mit mehreren.
 *
 * Parameter `code` (Profil in mm: `35 mm` bzw. `40 × 60 mm`), `name` (Schrank bzw. Artikel). Sprungziel ohne
 * Artikel ist die erste Schiene bzw. der erste Kanal des Profils im Schrank.
 */
const millimetres = (value: number): string => String(value / 100);

const profileText = (p: CabinetMaterialProfile): string =>
  p.kind === 'rail'
    ? `${millimetres(p.profileWidth)} mm`
    : `${millimetres(p.faceWidth)} × ${millimetres(p.depth)} mm`;

export function checkArticleCabinetMaterialWithoutArticle(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  if (state.cabinets.size === 0) return [];
  const articles = cabinetMaterialArticles(state);
  return cabinetMaterialDemand(state).flatMap((demand): Finding[] => {
    const first = demand.parts[0];
    if (first === undefined || articles.has(formatCabinetMaterialProfile(demand.profile)))
      return [];
    return [
      {
        params: {
          name: state.cabinets.get(demand.cabinetId)?.name ?? '',
          code: profileText(demand.profile),
        },
        targets: [
          {
            type: 'cabinetPart',
            surfaceId: first.surfaceId,
            part: { type: first.type, id: first.id },
          },
        ],
      },
    ];
  });
}

export function checkArticleCabinetMaterialAmbiguous(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  if (state.cabinets.size === 0) return [];
  const articles = cabinetMaterialArticles(state);
  const seen = new Set<string>();
  return cabinetMaterialDemand(state).flatMap((demand): Finding[] => {
    const key = formatCabinetMaterialProfile(demand.profile);
    const ids = articles.get(key) ?? [];
    if (ids.length < 2 || seen.has(key)) return [];
    seen.add(key);
    const names = ids.flatMap((id) => {
      const a = state.articles.get(id);
      return a === undefined ? [] : [`${a.manufacturer} ${a.orderNumber}`];
    });
    return [
      {
        params: { code: profileText(demand.profile), name: names.join(', ') },
        targets: ids.map((articleId) => ({ type: 'article', articleId })),
      },
    ];
  });
}
