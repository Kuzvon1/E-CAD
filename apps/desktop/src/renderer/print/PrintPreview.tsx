/** Vorschau eines Bogens: Papier mit dem Blatt an seiner Stelle und in seinem Maßstab. */
import { useEffect, useRef } from 'react';
import {
  PageFormats,
  type PageDisplayList,
  type PageFormatId,
  type PageOrientation,
  type PlannedPrintSheet,
} from '@ecad/core/contracts';
import { paintItems, StandardFontFamily } from '@ecad/render';
import { screenImages } from '../images/screenImages';

const MaxWidth = 420;
const MaxHeight = 320;

export interface PrintPreviewProps {
  readonly paper: PageFormatId;
  readonly orientation: PageOrientation;
  readonly sheet: PlannedPrintSheet;
  readonly page: PageDisplayList;
  readonly color: boolean;
  readonly label: string;
}

export function PrintPreview(props: PrintPreviewProps) {
  const { paper, orientation, sheet, page, color, label } = props;
  const ref = useRef<HTMLCanvasElement>(null);
  const size = PageFormats[paper];
  const paperWidth = orientation === 'landscape' ? size.height : size.width;
  const paperHeight = orientation === 'landscape' ? size.width : size.height;
  const fit = Math.min(MaxWidth / paperWidth, MaxHeight / paperHeight);
  const width = Math.round(paperWidth * fit);
  const height = Math.round(paperHeight * fit);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const images = screenImages();
    const paint = (): void => {
      const scale = fit * ratio * sheet.factor;
      const layer = document.createElement('canvas');
      layer.width = Math.max(1, Math.round(page.sheetWidth * scale));
      layer.height = Math.max(1, Math.round(page.sheetHeight * scale));
      const own = layer.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (own === null) return;
      paintItems(own, page.items, scale, undefined, images);
      ctx.drawImage(layer, sheet.offsetX * fit * ratio, sheet.offsetY * fit * ratio);
      layer.width = 0;
    };
    const off = images.subscribe(paint);
    paint();
    // Ohne geladene Schrift zeichnete der Canvas eine Ersatzschrift.
    void document.fonts.load(`16px ${StandardFontFamily}`).then(paint, () => undefined);
    return off;
  }, [page, sheet, fit, width, height]);

  return (
    <canvas
      ref={ref}
      className={color ? 'print-preview-canvas' : 'print-preview-canvas print-gray'}
      style={{ width, height }}
      role="img"
      aria-label={label}
      data-testid="print-preview"
    />
  );
}
