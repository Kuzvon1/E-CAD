import { useMemo } from 'react';
import { PreviewImage } from '../macros/previewImages';
import { buildSymbolPreview } from '@ecad/render';
import { LineTypePatterns, type DrawCommand, type SymbolDefinition } from '@ecad/core';

export interface SymbolPreviewSvgProps {
  readonly definition: SymbolDefinition;
  /** Höhe/Breite des Vorschaufeldes in Pixeln. */
  readonly size?: number;
  readonly color?: string;
  readonly showConnections?: boolean;
  readonly testId?: string;
}

const n = (value: number): number => Math.round(value * 1000) / 1000;

function arcPoint(cx: number, cy: number, r: number, angle: number): [number, number] {
  const a = (angle * Math.PI) / 180_000;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

export function renderCommand(command: DrawCommand, index: number) {
  const stroke = (s: {
    color: string;
    width: number;
    lineType: keyof typeof LineTypePatterns;
  }) => ({
    stroke: s.color,
    strokeWidth: s.width,
    strokeDasharray:
      LineTypePatterns[s.lineType].length > 0
        ? LineTypePatterns[s.lineType].map((p) => n(p * s.width)).join(' ')
        : undefined,
  });
  switch (command.op) {
    case 'line':
      return (
        <line
          key={index}
          x1={command.x1}
          y1={command.y1}
          x2={command.x2}
          y2={command.y2}
          {...stroke(command.stroke)}
        />
      );
    case 'polyline': {
      const pts: string[] = [];
      for (let i = 0; i < command.points.length; i += 2) {
        pts.push(`${String(command.points[i] ?? 0)},${String(command.points[i + 1] ?? 0)}`);
      }
      const common = {
        points: pts.join(' '),
        fill: command.fill ?? 'none',
        strokeLinejoin: 'round' as const,
        ...(command.stroke === null ? { stroke: 'none' } : stroke(command.stroke)),
      };
      return command.closed ? (
        <polygon key={index} {...common} />
      ) : (
        <polyline key={index} {...common} />
      );
    }
    case 'rect':
      return (
        <rect
          key={index}
          x={command.x}
          y={command.y}
          width={command.width}
          height={command.height}
          fill={command.fill ?? 'none'}
          {...(command.stroke === null ? { stroke: 'none' } : stroke(command.stroke))}
        />
      );
    case 'image':
      // M15: T10 – Bild selbst zeigen, wo die Vorschau seine Daten hat (macros/previewImages.tsx).
      return <PreviewImage key={index} command={command} renderPlaceholder={renderCommand} />;
    case 'circle':
      return (
        <circle
          key={index}
          cx={command.cx}
          cy={command.cy}
          r={command.r}
          fill={command.fill ?? 'none'}
          {...(command.stroke === null ? { stroke: 'none' } : stroke(command.stroke))}
        />
      );
    case 'arc': {
      const [x0, y0] = arcPoint(command.cx, command.cy, command.r, command.startAngle);
      const [x1, y1] = arcPoint(
        command.cx,
        command.cy,
        command.r,
        command.startAngle + command.sweepAngle,
      );
      const large = Math.abs(command.sweepAngle) > 180_000 ? 1 : 0;
      const sweep = command.sweepAngle > 0 ? 1 : 0;
      const d = `M${String(n(x0))} ${String(n(y0))}A${String(command.r)} ${String(command.r)} 0 ${String(large)} ${String(sweep)} ${String(n(x1))} ${String(n(y1))}`;
      return <path key={index} d={d} fill="none" {...stroke(command.stroke)} />;
    }
    case 'text': {
      const anchor =
        command.hAlign === 'left' ? 'start' : command.hAlign === 'center' ? 'middle' : 'end';
      const rotate = command.rotation === 0 ? '' : ` rotate(${String(command.rotation / 1000)})`;
      return (
        <text
          key={index}
          transform={`translate(${String(command.x)} ${String(command.y)})${rotate}`}
          fontSize={command.height / 0.72}
          textAnchor={anchor}
          fill={command.color}
          fontFamily="'ECAD Standard', sans-serif"
        >
          {command.text}
        </text>
      );
    }
  }
}

/** Vorschau eines Symbols als SVG (aus `buildSymbolPreview`, ohne innerHTML). */
export function SymbolPreviewSvg(props: SymbolPreviewSvgProps) {
  const { definition } = props;
  const size = props.size ?? 56;
  const preview = useMemo(
    () => buildSymbolPreview(definition, { color: props.color ?? '#1f2933' }),
    [definition, props.color],
  );
  const pad = 200;
  const { minX, minY, maxX, maxY } = preview.bounds;
  const width = Math.max(maxX - minX, 400) + 2 * pad;
  const height = Math.max(maxY - minY, 400) + 2 * pad;
  const viewBox = `${String(minX - pad)} ${String(minY - pad)} ${String(width)} ${String(height)}`;
  return (
    <svg
      className="symbol-preview"
      width={size}
      height={size}
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      data-testid={props.testId}
    >
      {preview.commands.map(renderCommand)}
      {props.showConnections === true
        ? preview.connections.map((c) => (
            <circle
              key={`${String(c.x)},${String(c.y)}`}
              cx={c.x}
              cy={c.y}
              r={45}
              fill="#d9480f"
              stroke="none"
            />
          ))
        : null}
    </svg>
  );
}
