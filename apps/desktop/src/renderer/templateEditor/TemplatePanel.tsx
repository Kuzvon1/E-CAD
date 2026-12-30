/** Seitenfeld: Angaben zum gewählten Element bzw. zur Vorlage (Größe, Rahmen, Strompfade). */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { templateDraftOperations as ops } from '@ecad/core';
import {
  LineTypes,
  type LineType,
  type TemplateElementRef,
  type TemplateSourceChoice,
  type TitleBlockDefinition,
  type TitleBlockFieldSource,
} from '@ecad/core/contracts';
import { CommitInput, MmRow, Row } from './inputs';
import { fieldOf, graphicOf, sourceLabel, type Translate } from './model';

type Apply = (
  label: string,
  update: (draft: TitleBlockDefinition) => TitleBlockDefinition,
) => boolean;

const Groups = ['project', 'page', 'structure', 'revision', 'custom'] as const;
const CustomPrefixes = {
  property: 'project.property.',
  pageField: 'page.field.',
} as const;
const DefaultZones = { targetSize: 5000, stripWidth: 500, textHeight: 250 };

/** Auswahl der Feldquelle mit deutschen Namen und Beispielwert; eigene Schlüssel sind möglich. */
export function SourceSelect(props: {
  readonly value: TitleBlockFieldSource;
  readonly testId: string;
  readonly sources: readonly TemplateSourceChoice[];
  readonly onChange: (source: TitleBlockFieldSource) => void;
}) {
  const { t } = useTranslation();
  const tr: Translate = (key, params) => t(key, params ?? {});
  const [custom, setCustom] = useState<keyof typeof CustomPrefixes | null>(null);
  const [key, setKey] = useState('');
  const known = props.sources.some((s) => s.source === props.value);
  const commitKey = (): void => {
    const name = key.trim();
    if (custom === null || name === '') return;
    props.onChange(`${CustomPrefixes[custom]}${name}`);
    setCustom(null);
    setKey('');
  };
  return (
    <>
      <select
        data-testid={props.testId}
        aria-label={t('templateEditor.sourceLabel')}
        value={custom === null ? props.value : `custom:${custom}`}
        onChange={(event) => {
          const next = event.target.value;
          if (next.startsWith('custom:')) setCustom(next.slice(7) as keyof typeof CustomPrefixes);
          else {
            setCustom(null);
            props.onChange(next as TitleBlockFieldSource);
          }
        }}
      >
        {known ? null : <option value={props.value}>{sourceLabel(props.value, tr)}</option>}
        {Groups.map((group) => (
          <optgroup key={group} label={t(`templateEditor.sourceGroup.${group}`)}>
            {props.sources
              .filter((s) => s.group === group)
              .map((s) => (
                <option key={s.source} value={s.source}>
                  {sourceLabel(s.source, tr)}
                  {s.example === '' ? '' : ` – ${s.example}`}
                </option>
              ))}
            {group === 'custom' ? (
              <>
                <option value="custom:property">{t('templateEditor.newProjectProperty')}</option>
                <option value="custom:pageField">{t('templateEditor.newPageField')}</option>
              </>
            ) : null}
          </optgroup>
        ))}
      </select>
      {custom === null ? null : (
        <span className="te-custom">
          <input
            data-testid={`${props.testId}-key`}
            aria-label={t('templateEditor.customKey')}
            placeholder={t('templateEditor.customKey')}
            value={key}
            maxLength={100}
            onChange={(event) => {
              setKey(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitKey();
              }
            }}
          />
          <button type="button" data-testid={`${props.testId}-key-ok`} onClick={commitKey}>
            {t('dialogs.apply')}
          </button>
        </span>
      )}
    </>
  );
}

const exampleOf = (
  sources: readonly TemplateSourceChoice[],
  source: TitleBlockFieldSource,
): string | null => {
  const example = sources.find((s) => s.source === source)?.example ?? '';
  return example === '' ? null : example;
};

export interface TemplatePanelProps {
  readonly draft: TitleBlockDefinition;
  readonly selection: readonly TemplateElementRef[];
  readonly sources: readonly TemplateSourceChoice[];
  readonly onApply: Apply;
  readonly onDelete: () => void;
  readonly onInvalid: () => void;
}

export function TemplatePanel(props: TemplatePanelProps) {
  const { selection } = props;
  const { t } = useTranslation();
  const only = selection.length === 1 ? selection[0] : undefined;
  return (
    <aside className="te-side" data-testid="te-side">
      {only !== undefined ? (
        <ElementSection {...props} reference={only} />
      ) : selection.length > 1 ? (
        <section>
          <h3>{t('templateEditor.selectionMany', { count: selection.length })}</h3>
          <button type="button" data-testid="te-delete" onClick={props.onDelete}>
            {t('templateEditor.delete')}
          </button>
        </section>
      ) : (
        <TemplateSection {...props} />
      )}
    </aside>
  );
}

function ElementSection(props: TemplatePanelProps & { readonly reference: TemplateElementRef }) {
  const { draft, reference: ref, onApply, onInvalid } = props;
  const { t } = useTranslation();
  const g = graphicOf(draft, ref);
  const field = fieldOf(draft, ref);
  if (g === undefined && field === undefined) return null;
  const update = (patch: Parameters<typeof ops.updateElement>[2]): boolean =>
    onApply('update', (d) => ops.updateElement(d, ref, patch));
  const mm = (
    label: string,
    testId: string,
    value: number,
    patch: (v: number) => Parameters<typeof ops.updateElement>[2],
  ) => (
    <MmRow
      label={t(`templateEditor.${label}`)}
      testId={testId}
      value={value}
      onInvalid={onInvalid}
      onCommit={(v) => update(patch(v ?? 0))}
    />
  );
  const select = (
    label: string,
    testId: string,
    value: string,
    options: readonly string[],
    optionKey: string,
    patch: (v: string) => Parameters<typeof ops.updateElement>[2],
  ) => (
    <Row label={label}>
      <select
        data-testid={testId}
        value={value}
        onChange={(event) => {
          update(patch(event.target.value));
        }}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {t(`${optionKey}.${o}`)}
          </option>
        ))}
      </select>
    </Row>
  );
  const textAlign = (item: {
    hAlign: 'left' | 'center' | 'right';
    vAlign: 'top' | 'middle' | 'baseline' | 'bottom';
  }) => (
    <>
      {select(
        t('templateEditor.hAlign'),
        'te-halign',
        item.hAlign,
        ['left', 'center', 'right'],
        'inspector.option.hAlign',
        (hAlign) => ({ hAlign: hAlign as typeof item.hAlign }),
      )}
      {select(
        t('templateEditor.vAlign'),
        'te-valign',
        item.vAlign,
        ['top', 'middle', 'baseline', 'bottom'],
        'inspector.option.vAlign',
        (vAlign) => ({ vAlign: vAlign as typeof item.vAlign }),
      )}
    </>
  );
  const kind = field !== undefined ? 'field' : (g?.kind ?? 'line');
  return (
    <section data-testid="te-element" data-kind={kind}>
      <h3>{t(`templateEditor.tool.${kind}`)}</h3>
      {field === undefined ? null : (
        <>
          <Row label={t('templateEditor.sourceLabel')}>
            <SourceSelect
              key={field.key}
              testId="te-source"
              value={field.source}
              sources={props.sources}
              onChange={(source) => {
                update({ source });
              }}
            />
          </Row>
          <p className="te-example" data-testid="te-example">
            {t('templateEditor.example')}:{' '}
            {exampleOf(props.sources, field.source) ?? t('templateEditor.exampleEmpty')}
          </p>
          <div className="te-grid2">
            {mm('x', 'te-x', field.position.x, (x) => ({ position: { ...field.position, x } }))}
            {mm('y', 'te-y', field.position.y, (y) => ({ position: { ...field.position, y } }))}
          </div>
          {mm('textHeight', 'te-height', field.height, (height) => ({ height }))}
          <MmRow
            label={t('templateEditor.maxWidth')}
            testId="te-maxwidth"
            value={field.maxWidth}
            allowEmpty
            onInvalid={onInvalid}
            onCommit={(maxWidth) => update({ maxWidth })}
          />
          {textAlign(field)}
        </>
      )}
      {g?.kind === 'text' ? (
        <>
          <Row label={t('templateEditor.content')}>
            <CommitInput
              testId="te-content"
              value={g.labelKey === null ? g.content : t(g.labelKey)}
              maxLength={200}
              onCommit={(content) => update({ content })}
            />
          </Row>
          <div className="te-grid2">
            {mm('x', 'te-x', g.position.x, (x) => ({ position: { ...g.position, x } }))}
            {mm('y', 'te-y', g.position.y, (y) => ({ position: { ...g.position, y } }))}
          </div>
          {mm('textHeight', 'te-height', g.height, (height) => ({ height }))}
          <Row label={t('templateEditor.rotation')}>
            <select
              data-testid="te-rotation"
              value={g.rotation}
              onChange={(event) => {
                update({ rotation: Number(event.target.value) });
              }}
            >
              {[0, 90_000, 180_000, 270_000].map((a) => (
                <option key={a} value={a}>
                  {a / 1000}°
                </option>
              ))}
              {[0, 90_000, 180_000, 270_000].includes(g.rotation) ? null : (
                <option value={g.rotation}>{g.rotation / 1000}°</option>
              )}
            </select>
          </Row>
          {textAlign(g)}
        </>
      ) : null}
      {g?.kind === 'line' ? (
        <>
          <div className="te-grid2">
            {mm('x1', 'te-x1', g.start.x, (x) => ({ start: { ...g.start, x } }))}
            {mm('y1', 'te-y1', g.start.y, (y) => ({ start: { ...g.start, y } }))}
            {mm('x2', 'te-x2', g.end.x, (x) => ({ end: { ...g.end, x } }))}
            {mm('y2', 'te-y2', g.end.y, (y) => ({ end: { ...g.end, y } }))}
          </div>
          {mm('lineWidth', 'te-linewidth', g.width, (width) => ({ width }))}
          {select(
            t('templateEditor.lineType'),
            'te-linetype',
            g.lineType,
            LineTypes,
            'inspector.option.lineType',
            (lineType) => ({ lineType: lineType as LineType }),
          )}
        </>
      ) : null}
      {g?.kind === 'rectangle' || g?.kind === 'image' ? (
        <div className="te-grid2">
          {mm('x', 'te-x', g.origin.x, (x) => ({ origin: { ...g.origin, x } }))}
          {mm('y', 'te-y', g.origin.y, (y) => ({ origin: { ...g.origin, y } }))}
          {mm('width', 'te-width', g.width, (width) =>
            g.kind === 'image'
              ? { width, height: Math.round((width * g.height) / g.width) }
              : { width },
          )}
          {mm('height', 'te-boxheight', g.height, (height) =>
            g.kind === 'image'
              ? { height, width: Math.round((height * g.width) / g.height) }
              : { height },
          )}
        </div>
      ) : null}
      {g?.kind === 'rectangle' ? (
        <>
          {mm('lineWidth', 'te-linewidth', g.lineWidth, (lineWidth) => ({ lineWidth }))}
          <label className="te-check">
            <input
              type="checkbox"
              data-testid="te-fill"
              checked={g.fill !== null}
              onChange={(event) => {
                update({ fill: event.target.checked ? '#d9d9d9' : null });
              }}
            />
            {t('templateEditor.fill')}
          </label>
          {g.fill === null ? null : (
            <Row label={t('templateEditor.fillColor')}>
              <input
                type="color"
                data-testid="te-fillcolor"
                value={g.fill}
                onChange={(event) => {
                  update({ fill: event.target.value });
                }}
              />
            </Row>
          )}
        </>
      ) : null}
      {g?.kind === 'image' ? (
        <>
          <Row label={t('templateEditor.rotation')}>
            <select
              data-testid="te-quarter"
              value={g.quarterTurns}
              onChange={(event) => {
                const quarterTurns = Number(event.target.value) as 0 | 1 | 2 | 3;
                // Vierteldrehungen tauschen Breite und Höhe.
                const swap = (quarterTurns - g.quarterTurns) % 2 !== 0;
                update({
                  quarterTurns,
                  ...(swap ? { width: g.height, height: g.width } : {}),
                });
              }}
            >
              {[0, 1, 2, 3].map((q) => (
                <option key={q} value={q}>
                  {q * 90}°
                </option>
              ))}
            </select>
          </Row>
          <label className="te-check">
            <input
              type="checkbox"
              data-testid="te-mirrored"
              checked={g.mirrored}
              onChange={(event) => {
                update({ mirrored: event.target.checked });
              }}
            />
            {t('templateEditor.mirrored')}
          </label>
        </>
      ) : null}
      <button type="button" data-testid="te-delete" onClick={props.onDelete}>
        {t('templateEditor.delete')}
      </button>
    </section>
  );
}

function TemplateSection({ draft, onApply, onInvalid }: TemplatePanelProps) {
  const { t } = useTranslation();
  const { frame, titleBlock } = draft;
  const zones = frame.zones;
  const setFrame = (patch: Parameters<typeof ops.setFrame>[1]): boolean =>
    onApply('frame', (d) => ops.setFrame(d, patch));
  const mm = (label: string, testId: string, value: number, commit: (v: number) => boolean) => (
    <MmRow
      label={t(`templateEditor.${label}`)}
      testId={testId}
      value={value}
      onInvalid={onInvalid}
      onCommit={(v) => commit(v ?? 0)}
    />
  );
  return (
    <>
      <section>
        <h3>{t('templateEditor.titleBlockSize')}</h3>
        <div className="te-grid2">
          {mm('width', 'te-tb-width', titleBlock.width, (v) =>
            onApply('size', (d) => ops.setSize(d, v, d.titleBlock.height)),
          )}
          {mm('height', 'te-tb-height', titleBlock.height, (v) =>
            onApply('size', (d) => ops.setSize(d, d.titleBlock.width, v)),
          )}
        </div>
      </section>
      <section>
        <h3>{t('templateEditor.frame')}</h3>
        <div className="te-grid2">
          {(['left', 'right', 'top', 'bottom'] as const).map((side) => (
            <div key={side}>
              {mm(`margin.${side}`, `te-margin-${side}`, frame.margins[side], (v) =>
                setFrame({ margins: { ...frame.margins, [side]: v } }),
              )}
            </div>
          ))}
        </div>
        {mm('frameLineWidth', 'te-frame-width', frame.lineWidth, (v) => setFrame({ lineWidth: v }))}
      </section>
      <section>
        <h3>{t('templateEditor.columns')}</h3>
        <label className="te-check">
          <input
            type="checkbox"
            data-testid="te-zones"
            checked={zones !== null}
            onChange={(event) => {
              setFrame({ zones: event.target.checked ? DefaultZones : null });
            }}
          />
          {t('templateEditor.zones')}
        </label>
        {zones === null ? null : (
          <>
            <Row label={t('templateEditor.columnMode')}>
              <select
                data-testid="te-column-mode"
                value={zones.columnCount === undefined ? 'width' : 'count'}
                onChange={(event) => {
                  setFrame({
                    zones: {
                      ...zones,
                      columnCount: event.target.value === 'count' ? 10 : undefined,
                    } as NonNullable<TitleBlockDefinition['frame']['zones']>,
                  });
                }}
              >
                <option value="width">{t('templateEditor.columnByWidth')}</option>
                <option value="count">{t('templateEditor.columnByCount')}</option>
              </select>
            </Row>
            {zones.columnCount === undefined ? (
              mm('columnTarget', 'te-column-width', zones.targetSize, (v) =>
                setFrame({ zones: { ...zones, targetSize: v } }),
              )
            ) : (
              <Row label={t('templateEditor.columnCount')}>
                <CommitInput
                  testId="te-column-count"
                  inputMode="numeric"
                  value={String(zones.columnCount)}
                  onCommit={(text) => {
                    if (!/^\s*\d+\s*$/.test(text)) {
                      onInvalid();
                      return false;
                    }
                    return setFrame({ zones: { ...zones, columnCount: Number(text) } });
                  }}
                />
              </Row>
            )}
            {mm('stripWidth', 'te-strip', zones.stripWidth, (v) =>
              setFrame({ zones: { ...zones, stripWidth: v } }),
            )}
            {mm('zoneTextHeight', 'te-zone-height', zones.textHeight, (v) =>
              setFrame({ zones: { ...zones, textHeight: v } }),
            )}
          </>
        )}
      </section>
    </>
  );
}
