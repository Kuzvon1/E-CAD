/**
 * Bilder in den SVG-Vorschauen der Makros (M15): Die Daten stecken in der Makrodatei und gehen als `data:`-Adresse
 * ins Bild (CSP erlaubt `img-src data:`). Ohne Daten bleibt der Rahmen mit Kreuz.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { decodeBase64, imageHeaderFits, imagePlaceholderCommands } from '@ecad/core';
import type { DrawCommand, EmbeddedImage, ImageDrawCommand } from '@ecad/core/contracts';

const PreviewImages = createContext<ReadonlyMap<string, string>>(new Map());

export const imageDataUrls = (
  images: readonly EmbeddedImage[] | undefined,
): ReadonlyMap<string, string> =>
  new Map(
    (images ?? [])
      .filter((i) => {
        const bytes = decodeBase64(i.data);
        return bytes !== null && imageHeaderFits({ ref: i.ref, bytes });
      })
      .map((i) => [i.ref.hash, `data:image/${i.ref.format};base64,${i.data}`] as const),
  );

export function PreviewImagesProvider({
  images,
  children,
}: {
  readonly images: readonly EmbeddedImage[] | undefined;
  readonly children: ReactNode;
}) {
  return <PreviewImages value={imageDataUrls(images)}>{children}</PreviewImages>;
}

export function PreviewImage({
  command,
  renderPlaceholder,
}: {
  readonly command: ImageDrawCommand;
  readonly renderPlaceholder: (command: DrawCommand, index: number) => ReactNode;
}) {
  const url = useContext(PreviewImages).get(command.image.hash);
  if (url === undefined) {
    return <g>{imagePlaceholderCommands(command).map(renderPlaceholder)}</g>;
  }
  // Erst spiegeln, dann drehen, dann ins Rechteck: Bei Vierteldrehungen tauschen Breite und Höhe.
  const turned = command.quarterTurns % 2 === 1;
  const width = turned ? command.height : command.width;
  const height = turned ? command.width : command.height;
  const x = command.x + command.width / 2;
  const y = command.y + command.height / 2;
  return (
    <image
      href={url}
      x={-width / 2}
      y={-height / 2}
      width={width}
      height={height}
      preserveAspectRatio="none"
      transform={`translate(${String(x)} ${String(y)}) rotate(${String(command.quarterTurns * 90)})${command.mirrored ? ' scale(-1 1)' : ''}`}
    />
  );
}
