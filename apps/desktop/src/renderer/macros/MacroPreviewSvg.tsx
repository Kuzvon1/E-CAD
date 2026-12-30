import type { EmbeddedImage } from '@ecad/core/contracts';
import { renderCommand } from '../symbols/SymbolPreviewSvg';
import type { MacroDrawing } from './macroPreview';
import { PreviewImagesProvider } from './previewImages';

/** Vorschaubild eines Makros als SVG. */
export function MacroPreviewSvg({
  drawing,
  label,
  images,
}: {
  readonly drawing: MacroDrawing | null;
  readonly label: string;
  readonly images?: readonly EmbeddedImage[] | undefined;
}) {
  if (drawing === null) return <div className="macro-preview" data-testid="macro-preview" />;
  const pad = 400;
  const { minX, minY, maxX, maxY } = drawing.bounds;
  const viewBox = `${String(minX - pad)} ${String(minY - pad)} ${String(maxX - minX + 2 * pad)} ${String(maxY - minY + 2 * pad)}`;
  return (
    <svg
      className="macro-preview"
      data-testid="macro-preview"
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={label}
    >
      <PreviewImagesProvider images={images}>
        {drawing.commands.map(renderCommand)}
      </PreviewImagesProvider>
    </svg>
  );
}
