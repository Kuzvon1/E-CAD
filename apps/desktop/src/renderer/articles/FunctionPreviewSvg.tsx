import { useMemo } from 'react';
import type { SymbolDefinition } from '@ecad/core/contracts';
import { renderCommand } from '../symbols/SymbolPreviewSvg';
import { PreviewSize, functionPreview } from './functionPreview';

const Color = '#1f2933';

/** Schaltzeichen mit den Anschlussnamen daneben, in fester Höhe (`functionPreview`). */
export function FunctionPreviewSvg({ definition }: { readonly definition: SymbolDefinition }) {
  const p = useMemo(() => functionPreview(definition, Color), [definition]);
  return (
    <svg
      className="function-preview-svg"
      width={p.width}
      height={p.height}
      viewBox={`0 0 ${String(p.width)} ${String(p.height)}`}
      aria-hidden="true"
    >
      <g transform={`translate(${String(p.x)} ${String(p.y)}) scale(${String(p.scale)})`}>
        {p.commands.map(renderCommand)}
      </g>
      {p.labels.map((l, i) => (
        <text
          key={i}
          x={l.x}
          y={l.y}
          textAnchor={l.anchor}
          fontSize={PreviewSize.font}
          fontFamily="'ECAD Standard', sans-serif"
          fill={Color}
        >
          {l.text}
        </text>
      ))}
    </svg>
  );
}
