/** Bilder einsetzen und ersetzen (ADR 0094): `insertImage`. */
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { updateImage } from '@ecad/core';
import type { EcadApi, EcadError, EntityId, ReadImageOutcome } from '@ecad/core/contracts';
import { onOutputRequest, type OutputHostProps } from '../output/outputHost';
import { useLatest } from '../ui/useLatest';
import { useProjectState } from '../useProjectState';
import { onReplaceImageRequest } from './imageRequests';
import { pickImage } from './pickImage';
import { screenImages } from './screenImages';

export interface ImageHostProps extends OutputHostProps {
  readonly describe: (error: EcadError) => string;
  readonly onMessage: (message: { readonly text: string; readonly kind: 'error' | 'info' }) => void;
}

export function ImageHost(props: ImageHostProps): null {
  const { t } = useTranslation();
  // Die Hosts bekommen das ganze `window.ecad`, typisiert sind nur die M15-Teile.
  const project = useProjectState(props.api as unknown as EcadApi);
  const projectId = project.status === 'open' ? project.info.projectId : null;
  useEffect(() => {
    screenImages().clear();
  }, [projectId]);

  const latest = useLatest({ props, t, projectId });
  /** Ein Dialog zur selben Zeit. */
  const busy = useRef(false);
  useEffect(() => {
    const choose = async (apply: (read: ReadImageOutcome) => void): Promise<void> => {
      const { props: current, t: tr, projectId: before } = latest.current;
      const api = current.api.images;
      if (api === undefined || before === null || busy.current) return;
      if (document.querySelector('[role="dialog"]') !== null) return;
      busy.current = true;
      try {
        const picked = await pickImage(api);
        // Inzwischen ein anderes Projekt: nichts davon gehört dorthin.
        if (latest.current.projectId !== before) return;
        if (!picked.ok) {
          if (picked.error.code !== 'CANCELLED') {
            current.onMessage({ text: current.describe(picked.error), kind: 'error' });
          }
          return;
        }
        const { orientation } = picked.value;
        if (orientation.quarterTurns !== 0 || orientation.mirrored) {
          current.onMessage({ text: tr('images.rotationApplied'), kind: 'info' });
        }
        apply(picked.value);
      } finally {
        busy.current = false;
      }
    };
    const insert = (): void => {
      if ((latest.current.props.controller?.pageId ?? null) === null) return;
      void choose(({ asset, orientation }) => {
        latest.current.props.controller?.startImagePlacement({
          image: asset.ref,
          ...orientation,
        });
      });
    };
    const replace = (objectId: EntityId): void => {
      void choose(({ asset, orientation }) => {
        latest.current.props.controller?.run(
          updateImage(objectId, { image: asset.ref, ...orientation }),
        );
      });
    };
    const offInsert = onOutputRequest((request) => {
      if (request.type === 'insertImage') insert();
    });
    const offReplace = onReplaceImageRequest(replace);
    return () => {
      offInsert();
      offReplace();
    };
  }, [latest]);
  return null;
}
