import { useEffect, useRef } from 'react';
import type { DisplayItem } from '@ecad/core/contracts';
import { paintItems } from '@ecad/render';
import { screenImages } from '../images/screenImages';
import type { SheetSize } from './exportSheets';

export interface DrawingPreviewProps {
  readonly sheet: SheetSize;
  readonly page: readonly DisplayItem[];
  /** Neu hinzukommende Zeichnung, farbig hervorgehoben. */
  readonly added: readonly DisplayItem[];
  readonly label: string;
}

const MaxWidth = 640;
const MaxHeight = 360;
const AddedColor = '#c2410c';

/** Stehendes Bild des Blatts mit der einzulesenden Zeichnung. */
export function DrawingPreview({ sheet, page, added, label }: DrawingPreviewProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const fit = Math.min(MaxWidth / sheet.width, MaxHeight / sheet.height);
  const width = Math.round(sheet.width * fit);
  const height = Math.round(sheet.height * fit);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const images = screenImages();
    const paint = (): void => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      paintItems(ctx, page, fit * ratio, undefined, images);
      paintItems(ctx, added, fit * ratio, AddedColor, images);
    };
    const off = images.subscribe(paint);
    paint();
    return off;
  }, [page, added, fit, width, height]);
  return (
    <canvas
      ref={ref}
      className="exchange-preview-canvas"
      style={{ width, height }}
      role="img"
      aria-label={label}
      data-testid="dxf-preview"
      data-added={added.length}
    />
  );
}
