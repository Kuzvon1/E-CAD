/** Vorschau auf A4 hoch und A3 quer mit den Zeichenfunktionen der Seiten (Rahmen, Pfade, Schriftfeld). */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { PageFormats } from '@ecad/core';
import { buildFrameItems, commandToSvg, fontTextMetrics, type SvgImageHref } from '@ecad/render';
import type { PageFormatId, PageOrientation, TitleBlockDefinition } from '@ecad/core/contracts';

const Sheets: readonly { format: PageFormatId; orientation: PageOrientation }[] = [
  { format: 'A4', orientation: 'portrait' },
  { format: 'A3', orientation: 'landscape' },
];

export interface TemplatePreviewProps {
  readonly draft: TitleBlockDefinition;
  readonly fieldText: (source: string) => string;
  readonly imageHref: SvgImageHref;
}

export function TemplatePreview({ draft, fieldText, imageHref }: TemplatePreviewProps) {
  const { t } = useTranslation();
  const sheets = useMemo(
    () =>
      Sheets.map(({ format, orientation }) => {
        const size = PageFormats[format];
        const landscape = orientation === 'landscape';
        const width = landscape ? size.height : size.width;
        const height = landscape ? size.width : size.height;
        const markup = buildFrameItems({
          page: undefined as never,
          template: { id: 'draft', name: '', builtinKey: null, definition: draft },
          sheetWidth: width,
          sheetHeight: height,
          layers: new Map(),
          metrics: fontTextMetrics,
          fields: { resolve: fieldText },
          translate: (key) => t(key),
        })
          .flatMap((item) => item.commands)
          .map((c) => commandToSvg(c, imageHref))
          .join('');
        return { format, orientation, width, height, markup };
      }),
    [draft, fieldText, imageHref, t],
  );
  return (
    <div className="te-preview" data-testid="te-preview">
      {sheets.map((s) => (
        <figure key={s.format}>
          <svg
            viewBox={`0 0 ${String(s.width)} ${String(s.height)}`}
            data-testid={`te-preview-${s.format}`}
            role="img"
            aria-label={`${s.format} ${t(`inspector.option.pageOrientation.${s.orientation}`)}`}
          >
            <rect width={s.width} height={s.height} fill="#ffffff" />
            <g dangerouslySetInnerHTML={{ __html: s.markup }} />
          </svg>
          <figcaption>
            {s.format} {t(`inspector.option.pageOrientation.${s.orientation}`)}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
