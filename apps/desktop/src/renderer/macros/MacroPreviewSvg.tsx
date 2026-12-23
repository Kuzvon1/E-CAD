import { renderCommand } from '../symbols/SymbolPreviewSvg';
import type { MacroDrawing } from './macroPreview';

/** Vorschaubild eines Makros als SVG. */
export function MacroPreviewSvg({
  drawing,
  label,
}: {
  readonly drawing: MacroDrawing | null;
  readonly label: string;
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
      {drawing.commands.map(renderCommand)}
    </svg>
  );
}
