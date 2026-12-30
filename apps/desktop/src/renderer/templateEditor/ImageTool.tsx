/**
 * Werkzeug „Bild“ des Schriftfeld-Editors: wählen, prüfen, mittig ins Schriftfeld setzen. Der Editor macht daraus
 * einen Undo-Schritt und wählt das Bild aus.
 */
import { useRef } from 'react';
import type {
  EcadError,
  EcadImageApi,
  ImageAsset,
  ReadImageOutcome,
  TemplateImageGraphic,
} from '@ecad/core/contracts';
import { defaultImageSize } from '../images/imageSize';
import { pickImage } from '../images/pickImage';

export interface TemplateImageToolProps {
  readonly label: string;
  readonly api: EcadImageApi | undefined;
  /** Größe des Schriftfelds (1/100 mm). */
  readonly area: { readonly width: number; readonly height: number };
  readonly onInsert: (graphic: TemplateImageGraphic, asset: ImageAsset) => void;
  readonly onError: (error: EcadError) => void;
  readonly onRotated: () => void;
}

/** Höchstens ein Viertel der Breite und ein Drittel der Höhe des Schriftfelds, mittig auf ganze Millimeter. */
export function templateImageGraphic(
  read: ReadImageOutcome,
  area: { readonly width: number; readonly height: number },
): TemplateImageGraphic {
  const { asset, orientation } = read;
  const size = defaultImageSize(asset.ref, orientation.quarterTurns, {
    width: Math.round(area.width / 4),
    height: Math.round(area.height / 3),
  });
  const center = (outer: number, inner: number): number =>
    Math.max(0, Math.round((outer - inner) / 200) * 100);
  return {
    kind: 'image',
    image: asset.ref,
    ...orientation,
    ...size,
    origin: { x: center(area.width, size.width), y: center(area.height, size.height) },
  };
}

export function TemplateImageToolButton(props: TemplateImageToolProps) {
  const busy = useRef(false);
  const choose = async (): Promise<void> => {
    const { api } = props;
    if (api === undefined || busy.current) return;
    busy.current = true;
    try {
      const picked = await pickImage(api);
      if (!picked.ok) {
        if (picked.error.code !== 'CANCELLED') props.onError(picked.error);
        return;
      }
      const { quarterTurns, mirrored } = picked.value.orientation;
      if (quarterTurns !== 0 || mirrored) props.onRotated();
      props.onInsert(templateImageGraphic(picked.value, props.area), picked.value.asset);
    } finally {
      busy.current = false;
    }
  };
  return (
    <button
      type="button"
      data-testid="te-tool-image"
      disabled={props.api === undefined}
      onClick={() => {
        void choose();
      }}
    >
      {props.label}
    </button>
  );
}
