import type { Box, DrawCommand, Vec2 } from '@ecad/core/contracts';

/** Verschiebt Zeichenbefehle um (dx, dy) (Seitenkoordinaten, 1/100 mm). Für Vorschauen im Overlay. */
export function translateCommand(command: DrawCommand, dx: number, dy: number): DrawCommand {
  switch (command.op) {
    case 'line':
      return {
        ...command,
        x1: command.x1 + dx,
        y1: command.y1 + dy,
        x2: command.x2 + dx,
        y2: command.y2 + dy,
      };
    case 'polyline': {
      const points = command.points.map((value, index) => value + (index % 2 === 0 ? dx : dy));
      return { ...command, points };
    }
    case 'rect':
    case 'image':
      return { ...command, x: command.x + dx, y: command.y + dy };
    case 'circle':
    case 'arc':
      return { ...command, cx: command.cx + dx, cy: command.cy + dy };
    case 'text':
      return { ...command, x: command.x + dx, y: command.y + dy };
  }
}

export function translateCommands(
  commands: readonly DrawCommand[],
  dx: number,
  dy: number,
): DrawCommand[] {
  return commands.map((command) => translateCommand(command, dx, dy));
}

export function translateVecs(points: readonly Vec2[], dx: number, dy: number): Vec2[] {
  return points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

export function unionBoxes(boxes: readonly Box[]): Box | null {
  let result: Box | null = null;
  for (const b of boxes) {
    result =
      result === null
        ? b
        : {
            minX: Math.min(result.minX, b.minX),
            minY: Math.min(result.minY, b.minY),
            maxX: Math.max(result.maxX, b.maxX),
            maxY: Math.max(result.maxY, b.maxY),
          };
  }
  return result;
}

/** Mitte eines Hüllkörpers, auf das Raster gerundet (Drehpunkt für Drehen/Spiegeln der Auswahl). */
export function gridPivot(box: Box, grid: number): { x: number; y: number } {
  const g = grid > 0 ? grid : 1;
  return {
    x: Math.round((box.minX + box.maxX) / 2 / g) * g,
    y: Math.round((box.minY + box.maxY) / 2 / g) * g,
  };
}
