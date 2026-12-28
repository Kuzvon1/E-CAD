/**
 * Schienen und Kanäle im Schrankfenster (ADR 0078): Bedarf je Profil des Schranks mit Artikelzuweisung. Die
 * Zuweisung gilt projektweit für alle Teile mit diesen Maßen.
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  assignCabinetMaterial,
  computeCabinetMaterial,
  formatCabinetMaterialProfile,
} from '@ecad/core';
import {
  QuantityScale,
  type ArticleData,
  type CabinetMaterialProfile,
  type CabinetMaterialUsage,
  type ChangeSet,
  type Command,
  type DocumentState,
  type EcadError,
  type EcadRendererApiM3,
  type EcadRendererApiM6,
  type EntityId,
} from '@ecad/core/contracts';
import { CabinetArticleDialog } from './CabinetArticleDialog';
import { articleStep } from './materialSteps';
import { formatMm } from './cabinetLogic';

export interface CabinetMaterialProps {
  readonly state: DocumentState;
  readonly cabinetId: EntityId | null;
  readonly api: EcadRendererApiM3;
  readonly run: (command: Command) => ChangeSet | null;
  readonly runSteps: (
    labelKey: string,
    steps: readonly ((previous: ChangeSet | null) => Command)[],
  ) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onError: (message: string | null) => void;
}

export function CabinetMaterial(props: CabinetMaterialProps) {
  const { state, cabinetId, run } = props;
  const { t, i18n } = useTranslation();
  const [choosing, setChoosing] = useState<CabinetMaterialProfile | null>(null);
  const usages = computeCabinetMaterial(state).filter((u) => u.cabinetId === cabinetId);
  if (usages.length === 0) return null;

  const profileName = (profile: CabinetMaterialProfile): string =>
    profile.kind === 'rail'
      ? t('cabinet.material.rail', { width: formatMm(profile.profileWidth, i18n.language) })
      : t('cabinet.material.duct', {
          width: formatMm(profile.faceWidth, i18n.language),
          depth: formatMm(profile.depth, i18n.language),
        });
  const quantity = (usage: CabinetMaterialUsage): string | null => {
    const article = usage.articleId === null ? undefined : state.articles.get(usage.articleId);
    if (article === undefined) return null;
    return `${new Intl.NumberFormat(i18n.language).format(usage.quantity / QuantityScale)} ${t(
      `articles.unit.${article.unit}`,
    )}`;
  };
  const articles = [...state.articles.values()].sort((a, b) =>
    `${a.manufacturer} ${a.orderNumber}`.localeCompare(`${b.manufacturer} ${b.orderNumber}`),
  );

  const chooseFromLibrary = (profile: CabinetMaterialProfile, data: ArticleData): void => {
    const step = articleStep(state, data);
    const assign = (articleId: EntityId | null) => assignCabinetMaterial({ profile, articleId });
    if (step.existing !== null) run(assign(step.existing));
    else {
      const error = props.runSteps('commands.assignCabinetMaterial', [
        () => step.upsert,
        (previous) => assign(step.createdId(previous)),
      ]);
      props.onError(error === null ? null : props.describe(error));
    }
    setChoosing(null);
  };

  return (
    <div className="cabinet-material" data-testid="cabinet-material">
      <h3>{t('cabinet.material.title')}</h3>
      <table>
        <thead>
          <tr>
            <th>{t('cabinet.material.profile')}</th>
            <th>{t('cabinet.material.pieces')}</th>
            <th>{t('cabinet.material.length')}</th>
          </tr>
        </thead>
        {usages.map((usage) => {
          const key = formatCabinetMaterialProfile(usage.profile);
          const name = profileName(usage.profile);
          const amount = quantity(usage);
          return (
            <tbody key={key} data-testid="cabinet-material-row" data-profile={key}>
              <tr>
                <th scope="row">{name}</th>
                <td>{usage.pieces}</td>
                <td>{formatMm(usage.totalLength, i18n.language)} mm</td>
              </tr>
              <tr>
                <td colSpan={3}>
                  <select
                    data-testid="cabinet-material-article"
                    aria-label={t('cabinet.material.articleFor', { profile: name })}
                    value={usage.articleId ?? ''}
                    onChange={(e) => {
                      run(
                        assignCabinetMaterial({
                          profile: usage.profile,
                          articleId: e.target.value === '' ? null : e.target.value,
                        }),
                      );
                    }}
                  >
                    <option value="">{t('cabinet.material.noArticle')}</option>
                    {articles.map((a) => (
                      <option key={a.id} value={a.id}>
                        {[a.manufacturer, a.orderNumber, a.description]
                          .filter((x) => x !== '')
                          .join(' · ')}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    data-testid="cabinet-material-library"
                    onClick={() => {
                      setChoosing(usage.profile);
                    }}
                  >
                    {t('cabinet.material.fromLibrary')}
                  </button>
                  <p className="hint" data-testid="cabinet-material-quantity">
                    {amount === null
                      ? t('cabinet.material.notListed')
                      : t('cabinet.material.listed', { quantity: amount })}
                  </p>
                </td>
              </tr>
            </tbody>
          );
        })}
      </table>
      <p className="hint">{t('cabinet.material.withoutWaste')}</p>
      {/* Außerhalb des Schrankfensters: Formulare dürfen nicht ineinander liegen. */}
      {choosing === null
        ? null
        : createPortal(
            <CabinetArticleDialog
              api={props.api as EcadRendererApiM6}
              profileName={profileName(choosing)}
              onChoose={(data) => {
                chooseFromLibrary(choosing, data);
              }}
              onClose={() => {
                setChoosing(null);
              }}
            />,
            document.body,
          )}
    </div>
  );
}
