import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addDuct,
  addRail,
  addSurface,
  createdEntityIds,
  deleteCabinet,
  deleteSurface,
  placeDevices,
  placePlcRack,
  removeParts,
  resolveCabinetDeviceSize,
  resolveDeviceUsages,
  updateCabinet,
  updateDuct,
  updatePlacements,
  updateRail,
  updateSurface,
} from '@ecad/core';
import {
  CabinetSurfaceKinds,
  type CabinetClearance,
  type CabinetLayoutModel,
  type CabinetPartRef,
  type CabinetSurfaceKind,
  type CabinetWiringModel,
  type ChangeSet,
  type Command,
  type DocumentState,
  type EntityId,
  type SymbolRotation,
} from '@ecad/core/contracts';
import { openAssignArticle, openProjectArticles } from '../articles/articlesUi';
import { CommitInput } from '../terminals/CommitInput';
import { AssumptionMark } from './assumptions';
import { Field } from '../ui/Modal';
import { deviceLabel, ductFill, formatMm, nextRail, parseMm } from './cabinetLogic';
import { freeLocations } from './NewCabinetDialog';

export interface CabinetPropertiesProps {
  readonly state: DocumentState;
  readonly layout: CabinetLayoutModel;
  readonly wiring: CabinetWiringModel | null;
  readonly surfaceId: EntityId;
  readonly selection: readonly CabinetPartRef[];
  /** Gewähltes, noch nicht platziertes Betriebsmittel. */
  readonly deviceId: EntityId | null;
  /** Führt aus; liefert die Änderungen oder `null` (Fehler steht im Fenster). */
  readonly run: (command: Command) => ChangeSet | null;
  readonly reportInvalid: () => void;
  readonly onSelect: (parts: readonly CabinetPartRef[]) => void;
}

interface NumberProps {
  readonly label: string;
  readonly testId: string;
  readonly value: number | null;
  readonly optional?: boolean;
  readonly onCommit: (value: number | null) => void;
}

/** Projektartikel, der die Maße liefert, sonst `null` (dann wird die Zuordnung angeboten). */
function sizeArticle(state: DocumentState, deviceId: EntityId): EntityId | null {
  const usages = resolveDeviceUsages(state, [deviceId]).usages.filter(
    (u) => u.accessoryOf === null && u.bridgeId === null,
  );
  return usages[0]?.articleId ?? null;
}

/** Rechte Spalte: Eigenschaften der Auswahl, sonst die der Fläche samt Schrank. */
export function CabinetProperties(props: CabinetPropertiesProps) {
  const { state, layout, run, surfaceId, selection, deviceId } = props;
  const { t, i18n } = useTranslation();
  const mm = (value: number): string => formatMm(value, i18n.language);

  const num = (p: NumberProps): ReactNode => (
    <Field label={p.label}>
      <CommitInput
        testId={p.testId}
        label={p.label}
        inputMode="decimal"
        value={p.value === null ? '' : mm(p.value)}
        onCommit={(text) => {
          if (p.optional === true && text.trim() === '') {
            p.onCommit(null);
            return;
          }
          const value = parseMm(text);
          if (value === null) props.reportInvalid();
          else p.onCommit(value);
        }}
      />
    </Field>
  );
  const nameField = (testId: string, value: string, commit: (v: string) => void): ReactNode => (
    <Field label={t('cabinet.field.name')}>
      <CommitInput
        testId={testId}
        label={t('cabinet.field.name')}
        maxLength={64}
        value={value}
        onCommit={commit}
      />
    </Field>
  );
  const remove = (part: CabinetPartRef): ReactNode => (
    <button
      type="button"
      data-testid="cabinet-remove"
      onClick={() => {
        if (run(removeParts([part])) !== null) props.onSelect([]);
      }}
    >
      {t(`cabinet.remove.${part.type}`)}
    </button>
  );

  if (deviceId !== null) {
    return (
      <UnplacedDevice key={`${deviceId}|${surfaceId}`} {...props} deviceId={deviceId} num={num} />
    );
  }

  if (selection.length > 1) {
    return (
      <div data-testid="cabinet-props">
        <h3>{t('cabinet.selectedCount', { number: selection.length })}</h3>
        <p className="hint">{t('cabinet.multiHint')}</p>
        <button
          type="button"
          data-testid="cabinet-remove"
          onClick={() => {
            if (run(removeParts(selection)) !== null) props.onSelect([]);
          }}
        >
          {t('cabinet.remove.selection')}
        </button>
      </div>
    );
  }

  const part = selection[0];
  if (part?.type === 'rail') {
    const rail = state.cabinetRails.get(part.id);
    if (rail === undefined) return null;
    const usage = layout.rails.get(rail.id);
    const update = (patch: Parameters<typeof updateRail>[1]): void => {
      run(updateRail(rail.id, patch));
    };
    return (
      <div data-testid="cabinet-props" key={rail.id}>
        <h3>
          {t('cabinet.rail')} {rail.name}
        </h3>
        {nameField('cabinet-rail-name', rail.name, (name) => {
          update({ name });
        })}
        <Field label={t('cabinet.field.orientation')}>
          <select
            data-testid="cabinet-rail-orientation"
            value={rail.orientation}
            onChange={(e) => {
              update({ orientation: e.target.value as 'horizontal' | 'vertical' });
            }}
          >
            <option value="horizontal">{t('cabinet.horizontal')}</option>
            <option value="vertical">{t('cabinet.vertical')}</option>
          </select>
        </Field>
        <div className="cabinet-grid2">
          {num({
            label: t('cabinet.field.x'),
            testId: 'cabinet-rail-x',
            value: rail.position.x,
            onCommit: (x) => {
              if (x !== null) update({ position: { x, y: rail.position.y } });
            },
          })}
          {num({
            label: t('cabinet.field.y'),
            testId: 'cabinet-rail-y',
            value: rail.position.y,
            onCommit: (y) => {
              if (y !== null) update({ position: { x: rail.position.x, y } });
            },
          })}
          {num({
            label: t('cabinet.field.length'),
            testId: 'cabinet-rail-length',
            value: rail.length,
            onCommit: (length) => {
              if (length !== null) update({ length });
            },
          })}
          {num({
            label: t('cabinet.field.profileWidth'),
            testId: 'cabinet-rail-profile',
            value: rail.profileWidth,
            onCommit: (profileWidth) => {
              if (profileWidth !== null) update({ profileWidth });
            },
          })}
        </div>
        {usage === undefined ? null : (
          <p className="hint" data-testid="cabinet-rail-usage">
            {t('cabinet.railUsage', {
              used: mm(usage.usedLength),
              free: mm(usage.freeLength),
              gap: mm(usage.largestGap),
            })}
          </p>
        )}
        {remove(part)}
      </div>
    );
  }

  if (part?.type === 'duct') {
    const duct = state.cabinetDucts.get(part.id);
    if (duct === undefined) return null;
    const update = (patch: Parameters<typeof updateDuct>[1]): void => {
      run(updateDuct(duct.id, patch));
    };
    const required = (key: 'length' | 'faceWidth' | 'depth') => (value: number | null) => {
      if (value !== null) update({ [key]: value });
    };
    return (
      <div data-testid="cabinet-props" key={duct.id}>
        <h3>
          {t('cabinet.duct')} {duct.name}
        </h3>
        {nameField('cabinet-duct-name', duct.name, (name) => {
          update({ name });
        })}
        <Field label={t('cabinet.field.orientation')}>
          <select
            data-testid="cabinet-duct-orientation"
            value={duct.orientation}
            onChange={(e) => {
              update({ orientation: e.target.value as 'horizontal' | 'vertical' });
            }}
          >
            <option value="horizontal">{t('cabinet.horizontal')}</option>
            <option value="vertical">{t('cabinet.vertical')}</option>
          </select>
        </Field>
        <div className="cabinet-grid2">
          {num({
            label: t('cabinet.field.x'),
            testId: 'cabinet-duct-x',
            value: duct.position.x,
            onCommit: (x) => {
              if (x !== null) update({ position: { x, y: duct.position.y } });
            },
          })}
          {num({
            label: t('cabinet.field.y'),
            testId: 'cabinet-duct-y',
            value: duct.position.y,
            onCommit: (y) => {
              if (y !== null) update({ position: { x: duct.position.x, y } });
            },
          })}
          {num({
            label: t('cabinet.field.length'),
            testId: 'cabinet-duct-length',
            value: duct.length,
            onCommit: required('length'),
          })}
          {num({
            label: t('cabinet.field.faceWidth'),
            testId: 'cabinet-duct-width',
            value: duct.faceWidth,
            onCommit: required('faceWidth'),
          })}
          {num({
            label: t('cabinet.field.depth'),
            testId: 'cabinet-duct-depth',
            value: duct.depth,
            onCommit: required('depth'),
          })}
          <Field label={t('cabinet.field.maxFill')}>
            <CommitInput
              testId="cabinet-duct-maxfill"
              label={t('cabinet.field.maxFill')}
              inputMode="numeric"
              value={duct.maxFillPercent === null ? '' : String(duct.maxFillPercent)}
              onCommit={(text) => {
                const value = text.trim() === '' ? null : Number(text.trim().replace(',', '.'));
                if (value !== null && !Number.isFinite(value)) props.reportInvalid();
                else update({ maxFillPercent: value });
              }}
            />
          </Field>
        </div>
        <DuctFill {...props} ductIds={[duct.id]} />
        {remove(part)}
      </div>
    );
  }

  if (part?.type === 'placement') {
    const placement = state.cabinetPlacements.get(part.id);
    const item = layout.items.find((i) => i.placementId === part.id);
    if (placement === undefined || item === undefined) return null;
    const mount = placement.mount;
    const id = placement.deviceId;
    const clearance = placement.clearance ?? state.settings.cabinet.defaultClearance;
    const setClearance = (key: keyof CabinetClearance, value: number): void => {
      run(updatePlacements([placement.id], { clearance: { ...clearance, [key]: value } }));
    };
    const article = sizeArticle(state, id);
    const rails = state
      .getCabinetRailIds(surfaceId)
      .flatMap((r) => state.cabinetRails.get(r) ?? [])
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    return (
      <div data-testid="cabinet-props" key={placement.id}>
        <h3 data-testid="cabinet-props-device">{deviceLabel(state, id)}</h3>
        <Field label={t('cabinet.field.mountOn')}>
          <select
            data-testid="cabinet-mount"
            value={mount.type === 'rail' ? mount.railId : ''}
            onChange={(e) => {
              const railId = e.target.value;
              run(
                placeDevices(
                  [id],
                  railId === ''
                    ? {
                        type: 'surface',
                        surfaceId,
                        position: { x: item.box.minX, y: item.box.minY },
                      }
                    : { type: 'rail', railId },
                ),
              );
            }}
          >
            {rails.map((r) => (
              <option key={r.id} value={r.id}>
                {t('cabinet.rail')} {r.name}
              </option>
            ))}
            <option value="">{t('cabinet.onSurface')}</option>
          </select>
        </Field>
        <div className="cabinet-grid2">
          {mount.type === 'rail' ? (
            <>
              {num({
                label: t('cabinet.field.offset'),
                testId: 'cabinet-offset',
                value: mount.offset,
                onCommit: (offset) => {
                  if (offset !== null) {
                    run(placeDevices([id], { ...mount, offset }));
                  }
                },
              })}
              {num({
                label: t('cabinet.field.axisOffset'),
                testId: 'cabinet-axis-offset',
                value: mount.axisOffset,
                onCommit: (axisOffset) => {
                  if (axisOffset !== null) run(placeDevices([id], { ...mount, axisOffset }));
                },
              })}
            </>
          ) : mount.type === 'surface' ? (
            <>
              {num({
                label: t('cabinet.field.x'),
                testId: 'cabinet-x',
                value: mount.position.x,
                onCommit: (x) => {
                  if (x !== null) {
                    run(placeDevices([id], { ...mount, position: { x, y: mount.position.y } }));
                  }
                },
              })}
              {num({
                label: t('cabinet.field.y'),
                testId: 'cabinet-y',
                value: mount.position.y,
                onCommit: (y) => {
                  if (y !== null) {
                    run(placeDevices([id], { ...mount, position: { x: mount.position.x, y } }));
                  }
                },
              })}
              <Field label={t('cabinet.field.rotation')}>
                <select
                  data-testid="cabinet-rotation"
                  value={String(mount.rotation)}
                  onChange={(e) => {
                    const rotation = Number(e.target.value) as SymbolRotation;
                    run(placeDevices([id], { ...mount, rotation }));
                  }}
                >
                  {[0, 90_000, 180_000, 270_000].map((r) => (
                    <option key={r} value={String(r)}>
                      {r / 1_000}°
                    </option>
                  ))}
                </select>
              </Field>
            </>
          ) : null}
        </div>
        <fieldset>
          <legend>
            {t('cabinet.clearance')}
            {placement.clearance === null ? <AssumptionMark /> : null}
          </legend>
          <div className="cabinet-grid2">
            {(['top', 'bottom', 'left', 'right'] as const).map((key) => (
              <div key={key}>
                {num({
                  label: t(`cabinet.side.${key}`),
                  testId: `cabinet-clearance-${key}`,
                  value: clearance[key],
                  onCommit: (value) => {
                    if (value !== null) setClearance(key, value);
                  },
                })}
              </div>
            ))}
          </div>
          <button
            type="button"
            data-testid="cabinet-clearance-reset"
            disabled={placement.clearance === null}
            onClick={() => {
              run(updatePlacements([placement.id], { clearance: null }));
            }}
          >
            {t('cabinet.clearanceDefault')}
          </button>
        </fieldset>
        <p className="hint" data-testid="cabinet-size">
          {t('cabinet.size', {
            width: mm(item.size.width),
            height: mm(item.size.height),
            depth: item.size.depth === null ? '?' : mm(item.size.depth),
          })}
        </p>
        {item.size.missing.length === 0 ? null : (
          <p className="cabinet-warning">
            {t('cabinet.sizeMissing')}
            <AssumptionMark />
          </p>
        )}
        <div className="row">
          <button
            type="button"
            data-testid="cabinet-open-article"
            onClick={() => {
              if (article === null) openAssignArticle([{ kind: 'device', id }]);
              else openProjectArticles(article);
            }}
          >
            {article === null ? t('cabinet.assignArticle') : t('cabinet.openArticle')}
          </button>
          <button
            type="button"
            data-testid="cabinet-not-mounted"
            onClick={() => {
              if (run(placeDevices([id], { type: 'notMounted' })) !== null) props.onSelect([]);
            }}
          >
            {t('cabinet.markNotMounted')}
          </button>
          {remove(part)}
        </div>
      </div>
    );
  }

  return <SurfacePanel key={surfaceId} {...props} num={num} nameField={nameField} />;
}

/** Füllgrad je Kanal; Kabel zählen nicht mit. */
function DuctFill(props: CabinetPropertiesProps & { readonly ductIds: readonly EntityId[] }) {
  const { state, wiring, surfaceId } = props;
  const { t, i18n } = useTranslation();
  const cabinetId = state.cabinetSurfaces.get(surfaceId)?.cabinetId;
  if (wiring === null || cabinetId === undefined || props.ductIds.length === 0) return null;
  const fill = ductFill(state, wiring, cabinetId, props.ductIds, i18n.language);
  return (
    <div>
      <table className="cabinet-fill" data-testid="cabinet-fill">
        <thead>
          <tr>
            <th>{t('cabinet.duct')}</th>
            <th>{t('cabinet.wires')}</th>
            <th>
              {t('cabinet.fill')}
              <AssumptionMark />
            </th>
          </tr>
        </thead>
        <tbody>
          {fill.rows.map((row) => (
            <tr key={row.ductId} className={row.exceeded ? 'exceeded' : undefined}>
              <td>{row.name}</td>
              <td>
                {row.wireCount}
                {row.unknownDiameterCount === 0 ? null : (
                  <div>{t('cabinet.fillUnknown', { number: row.unknownDiameterCount })}</div>
                )}
              </td>
              <td>
                {row.atLeast ? `${t('cabinet.fillAtLeast')} ` : ''}
                {row.percent} % / {row.limitPercent} %
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {fill.unroutedCount === 0 ? null : (
        <p className="cabinet-warning" data-testid="cabinet-fill-unrouted">
          {t('cabinet.fillUnrouted', { number: fill.unroutedCount })}
        </p>
      )}
      <p className="hint">{t('cabinet.fillHint')}</p>
    </div>
  );
}

type NumberField = (p: NumberProps) => ReactNode;

/** Noch nicht platziertes Betriebsmittel: Platzieren über Zahlen (ohne Maus). */
function UnplacedDevice(
  props: CabinetPropertiesProps & { readonly deviceId: EntityId; readonly num: NumberField },
) {
  const { state, run, surfaceId, deviceId } = props;
  const { t, i18n } = useTranslation();
  const mm = (value: number): string => formatMm(value, i18n.language);
  const rails = state
    .getCabinetRailIds(surfaceId)
    .flatMap((r) => state.cabinetRails.get(r) ?? [])
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const [target, setTarget] = useState<string>(rails[0]?.id ?? '');
  const [offset, setOffset] = useState('');
  const [x, setX] = useState('0');
  const [y, setY] = useState('0');
  const size = resolveCabinetDeviceSize(state, deviceId);
  const article = sizeArticle(state, deviceId);
  const railId = rails.some((r) => r.id === target) ? target : '';

  const place = (): void => {
    let command: Command;
    if (railId !== '') {
      const value = offset.trim() === '' ? undefined : parseMm(offset);
      if (value === null) {
        props.reportInvalid();
        return;
      }
      command = placeDevices([deviceId], { type: 'rail', railId, offset: value });
    } else {
      const px = parseMm(x);
      const py = parseMm(y);
      if (px === null || py === null) {
        props.reportInvalid();
        return;
      }
      command = placeDevices([deviceId], {
        type: 'surface',
        surfaceId,
        position: { x: px, y: py },
      });
    }
    const changes = run(command);
    const id = changes === null ? undefined : createdEntityIds(changes, 'cabinetPlacement')[0];
    if (id !== undefined) props.onSelect([{ type: 'placement', id }]);
  };
  const input = (
    label: string,
    testId: string,
    value: string,
    initial: string,
    set: (v: string) => void,
  ) => (
    <Field label={label}>
      <input
        data-testid={testId}
        inputMode="decimal"
        value={value}
        data-escape-local={value === initial ? undefined : ''}
        onChange={(e) => {
          set(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            place();
          } else if (e.key === 'Escape') {
            set(initial);
          }
        }}
      />
    </Field>
  );

  return (
    <div data-testid="cabinet-props">
      <h3 data-testid="cabinet-props-device">{deviceLabel(state, deviceId)}</h3>
      <p className="hint">
        {t('cabinet.size', {
          width: mm(size.width),
          height: mm(size.height),
          depth: size.depth === null ? '?' : mm(size.depth),
        })}
      </p>
      {size.missing.length === 0 ? null : (
        <p className="cabinet-warning">{t('cabinet.sizeMissing')}</p>
      )}
      <Field label={t('cabinet.field.mountOn')}>
        <select
          data-testid="cabinet-place-target"
          value={railId}
          onChange={(e) => {
            setTarget(e.target.value);
          }}
        >
          {rails.map((r) => (
            <option key={r.id} value={r.id}>
              {t('cabinet.rail')} {r.name}
            </option>
          ))}
          <option value="">{t('cabinet.onSurface')}</option>
        </select>
      </Field>
      {railId !== '' ? (
        <>
          {input(t('cabinet.field.offset'), 'cabinet-place-offset', offset, '', setOffset)}
          <p className="hint">{t('cabinet.offsetHint')}</p>
        </>
      ) : (
        <div className="cabinet-grid2">
          {input(t('cabinet.field.x'), 'cabinet-place-x', x, '0', setX)}
          {input(t('cabinet.field.y'), 'cabinet-place-y', y, '0', setY)}
        </div>
      )}
      <div className="row">
        <button type="button" className="primary" data-testid="cabinet-place" onClick={place}>
          {t('cabinet.place')}
        </button>
        <button
          type="button"
          data-testid="cabinet-open-article"
          onClick={() => {
            if (article === null) openAssignArticle([{ kind: 'device', id: deviceId }]);
            else openProjectArticles(article);
          }}
        >
          {article === null ? t('cabinet.assignArticle') : t('cabinet.openArticle')}
        </button>
        <button
          type="button"
          data-testid="cabinet-not-mounted"
          onClick={() => {
            run(placeDevices([deviceId], { type: 'notMounted' }));
          }}
        >
          {t('cabinet.markNotMounted')}
        </button>
      </div>
    </div>
  );
}

/** Ohne Auswahl: neue Schiene bzw. Kanal, Fläche, Schrank, SPS-Rack, Füllgrad. */
function SurfacePanel(
  props: CabinetPropertiesProps & {
    readonly num: NumberField;
    readonly nameField: (testId: string, value: string, commit: (v: string) => void) => ReactNode;
  },
) {
  const { state, run, surfaceId, num, nameField } = props;
  const { t } = useTranslation();
  const surface = state.cabinetSurfaces.get(surfaceId);
  if (surface === undefined) return null;
  const cabinet = state.cabinets.get(surface.cabinetId);
  if (cabinet === undefined) return null;
  const update = (patch: Parameters<typeof updateSurface>[1]): void => {
    run(updateSurface(surface.id, patch));
  };
  const locations = freeLocations(state);
  const current = cabinet.locationNodeId;
  const currentNode = current === null ? undefined : state.structureNodes.get(current);
  return (
    <div data-testid="cabinet-props">
      <NewLinear {...props} kind="rail" />
      <NewLinear {...props} kind="duct" />
      <PlcRack {...props} />
      <fieldset>
        <legend>{t('cabinet.surface')}</legend>
        {nameField('cabinet-surface-name', surface.name, (name) => {
          update({ name });
        })}
        <div className="cabinet-grid2">
          {num({
            label: t('cabinet.field.width'),
            testId: 'cabinet-surface-width',
            value: surface.width,
            onCommit: (width) => {
              if (width !== null) update({ width });
            },
          })}
          {num({
            label: t('cabinet.field.height'),
            testId: 'cabinet-surface-height',
            value: surface.height,
            onCommit: (height) => {
              if (height !== null) update({ height });
            },
          })}
          {num({
            label: t('cabinet.field.availableDepth'),
            testId: 'cabinet-surface-depth',
            value: surface.availableDepth,
            optional: true,
            onCommit: (availableDepth) => {
              update({ availableDepth });
            },
          })}
        </div>
        <div className="cabinet-grid2">
          {num({
            label: t('cabinet.field.transitionX'),
            testId: 'cabinet-transition-x',
            value: surface.wireTransition.x,
            onCommit: (x) => {
              if (x !== null) update({ wireTransition: { x, y: surface.wireTransition.y } });
            },
          })}
          {num({
            label: t('cabinet.field.transitionY'),
            testId: 'cabinet-transition-y',
            value: surface.wireTransition.y,
            onCommit: (y) => {
              if (y !== null) update({ wireTransition: { x: surface.wireTransition.x, y } });
            },
          })}
        </div>
        <div className="row">
          <select
            aria-label={t('cabinet.addSurface')}
            data-testid="cabinet-surface-add"
            value=""
            onChange={(e) => {
              const kind = e.target.value as CabinetSurfaceKind;
              const names = new Set(
                state
                  .getCabinetSurfaceIds(cabinet.id)
                  .map((id) => state.cabinetSurfaces.get(id)?.name),
              );
              const base = t(`cabinet.surfaceKind.${kind}`);
              let name = base;
              for (let n = 2; names.has(name); n++) name = `${base} ${String(n)}`;
              run(
                addSurface(cabinet.id, {
                  kind,
                  name,
                  width: kind === 'sidePanel' ? 20_000 : 50_000,
                  height: 70_000,
                  availableDepth: null,
                }),
              );
            }}
          >
            <option value="" disabled>
              {t('cabinet.addSurface')}
            </option>
            {CabinetSurfaceKinds.map((k) => (
              <option key={k} value={k}>
                {t(`cabinet.surfaceKind.${k}`)}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="cabinet-surface-delete"
            onClick={() => {
              run(deleteSurface(surface.id));
            }}
          >
            {t('cabinet.deleteSurface')}
          </button>
        </div>
      </fieldset>
      <fieldset>
        <legend>{t('cabinet.cabinet')}</legend>
        {nameField('cabinet-name', cabinet.name, (name) => {
          run(updateCabinet(cabinet.id, { name }));
        })}
        <Field label={t('cabinet.field.location')}>
          <select
            data-testid="cabinet-location"
            value={current ?? ''}
            onChange={(e) => {
              run(
                updateCabinet(cabinet.id, {
                  locationNodeId: e.target.value === '' ? null : e.target.value,
                }),
              );
            }}
          >
            {currentNode === undefined ? null : (
              <option value={currentNode.id}>+{currentNode.code}</option>
            )}
            <option value="">{t('cabinet.noLocation')}</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="cabinet-grid2">
          {(['outerWidth', 'outerHeight', 'outerDepth'] as const).map((key) => (
            <div key={key}>
              {num({
                label: t(`cabinet.field.${key}`),
                testId: `cabinet-${key}`,
                value: cabinet[key],
                optional: true,
                onCommit: (value) => {
                  run(updateCabinet(cabinet.id, { [key]: value }));
                },
              })}
            </div>
          ))}
        </div>
        <button
          type="button"
          data-testid="cabinet-delete"
          onClick={() => {
            run(deleteCabinet(cabinet.id));
          }}
        >
          {t('cabinet.deleteCabinet')}
        </button>
      </fieldset>
      <DuctFill {...props} ductIds={state.getCabinetDuctIds(surfaceId)} />
    </div>
  );
}

/** „Neue Hutschiene“ bzw. „Neuer Kabelkanal“ über Zahlen. */
function NewLinear(props: CabinetPropertiesProps & { readonly kind: 'rail' | 'duct' }) {
  const { state, run, surfaceId, kind } = props;
  const { t, i18n } = useTranslation();
  const mm = (value: number): string => formatMm(value, i18n.language);
  const surface = state.cabinetSurfaces.get(surfaceId);
  const [orientation, setOrientation] = useState<'horizontal' | 'vertical'>('horizontal');
  const [draft, setDraft] = useState<
    Partial<Record<'x' | 'y' | 'length' | 'width', string | undefined>>
  >({});
  if (surface === undefined) return null;
  const suggestion =
    kind === 'rail'
      ? nextRail(state, surface)
      : { position: { x: 0, y: 0 }, length: surface.width };
  const values = {
    x: draft.x ?? mm(suggestion.position.x),
    y: draft.y ?? mm(suggestion.position.y),
    length: draft.length ?? mm(orientation === 'horizontal' ? suggestion.length : surface.height),
    width: draft.width ?? (kind === 'rail' ? '35' : '40'),
  };
  const add = (): void => {
    const x = parseMm(values.x);
    const y = parseMm(values.y);
    const length = parseMm(values.length);
    const width = parseMm(values.width);
    if (x === null || y === null || length === null || width === null) {
      props.reportInvalid();
      return;
    }
    const base = { surfaceId, orientation, position: { x, y }, length };
    const changes = run(
      kind === 'rail'
        ? addRail({ ...base, profileWidth: width })
        : addDuct({ ...base, faceWidth: width, depth: 6_000, maxFillPercent: null }),
    );
    // Nächster Vorschlag wieder aus der Fläche.
    if (changes !== null) setDraft({});
  };
  return (
    <fieldset>
      <legend>{t(`cabinet.new.${kind}`)}</legend>
      <Field label={t('cabinet.field.orientation')}>
        <select
          data-testid={`cabinet-new-${kind}-orientation`}
          value={orientation}
          onChange={(e) => {
            setOrientation(e.target.value as 'horizontal' | 'vertical');
          }}
        >
          <option value="horizontal">{t('cabinet.horizontal')}</option>
          <option value="vertical">{t('cabinet.vertical')}</option>
        </select>
      </Field>
      <div className="cabinet-grid4">
        {(['x', 'y', 'length', 'width'] as const).map((key) => {
          const label = t(
            key === 'width'
              ? `cabinet.field.${kind === 'rail' ? 'profileWidth' : 'faceWidth'}`
              : `cabinet.field.${key}`,
          );
          return (
            <Field key={key} label={label}>
              <input
                data-testid={`cabinet-new-${kind}-${key}`}
                inputMode="decimal"
                value={values[key]}
                data-escape-local={draft[key] === undefined ? undefined : ''}
                onChange={(e) => {
                  setDraft({ ...draft, [key]: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    add();
                  } else if (e.key === 'Escape') {
                    setDraft({ ...draft, [key]: undefined });
                  }
                }}
              />
            </Field>
          );
        })}
      </div>
      <button type="button" data-testid={`cabinet-add-${kind}`} onClick={add}>
        {t(`cabinet.add.${kind}`)}
      </button>
    </fieldset>
  );
}

/** Baugruppen eines Racks in Steckplatzreihenfolge auf eine Schiene setzen. */
function PlcRack(props: CabinetPropertiesProps) {
  const { state, run, surfaceId } = props;
  const { t } = useTranslation();
  const [rackKey, setRackKey] = useState('');
  const [railKey, setRailKey] = useState('');
  const racks = new Map<string, { stationId: EntityId; rack: number; label: string }>();
  for (const module of state.plcModules.values()) {
    if (module.stationId === null) continue;
    const station = state.plcStations.get(module.stationId);
    if (station === undefined) continue;
    const key = `${station.id}|${String(module.rack)}`;
    racks.set(key, {
      stationId: station.id,
      rack: module.rack,
      label: t('cabinet.rackLabel', { station: station.name, rack: module.rack }),
    });
  }
  const rails = state.getCabinetRailIds(surfaceId).flatMap((r) => state.cabinetRails.get(r) ?? []);
  const sortedRacks = [...racks].sort((a, b) =>
    a[1].label.localeCompare(b[1].label, undefined, { numeric: true }),
  );
  const rack = racks.get(rackKey) ?? sortedRacks[0]?.[1];
  const railId = rails.some((r) => r.id === railKey) ? railKey : rails[0]?.id;
  if (rack === undefined || railId === undefined) return null;
  return (
    <fieldset>
      <legend>{t('cabinet.plcRack')}</legend>
      <div className="cabinet-grid2">
        <select
          aria-label={t('cabinet.plcRack')}
          data-testid="cabinet-rack"
          value={`${rack.stationId}|${String(rack.rack)}`}
          onChange={(e) => {
            setRackKey(e.target.value);
          }}
        >
          {sortedRacks.map(([key, value]) => (
            <option key={key} value={key}>
              {value.label}
            </option>
          ))}
        </select>
        <select
          aria-label={t('cabinet.rail')}
          data-testid="cabinet-rack-rail"
          value={railId}
          onChange={(e) => {
            setRailKey(e.target.value);
          }}
        >
          {rails.map((r) => (
            <option key={r.id} value={r.id}>
              {t('cabinet.rail')} {r.name}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        data-testid="cabinet-place-rack"
        onClick={() => {
          run(placePlcRack({ stationId: rack.stationId, rack: rack.rack, railId }));
        }}
      >
        {t('cabinet.placeRack')}
      </button>
    </fieldset>
  );
}
