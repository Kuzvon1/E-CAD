/**
 * Werkzeug „Bild“ des Schriftfeld-Editors.
 *
 * M15 T8 – Bild einsetzen: Hier `image:import` aufrufen, mit `decodeImage` prüfen und `onInsert` mit der fertigen
 * Grafik (`TemplateImageGraphic`, lokale Koordinaten) aufrufen; der Editor macht daraus einen Undo-Schritt und wählt
 * das Bild aus. Verschieben, Größe, Drehen und Spiegeln vorhandener Bilder gibt es schon.
 */
import type { TemplateImageGraphic } from '@ecad/core/contracts';

export interface TemplateImageToolProps {
  readonly label: string;
  readonly onInsert: (graphic: TemplateImageGraphic) => void;
}

export function TemplateImageToolButton({ label }: TemplateImageToolProps) {
  return (
    <button type="button" data-testid="te-tool-image" disabled>
      {label}
    </button>
  );
}
