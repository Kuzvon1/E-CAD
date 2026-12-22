// @vitest-environment jsdom
import type * as Core from '@ecad/core';
import { createDocumentState } from '@ecad/core';
import { buildGoldenPlc } from '@ecad/core/test-support';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

const builds = vi.hoisted(() => ({ count: 0 }));
vi.mock('@ecad/core', async (original) => {
  const core = await original<typeof Core>();
  return {
    ...core,
    buildPlcTree: (...args: Parameters<typeof core.buildPlcTree>) => {
      builds.count += 1;
      return core.buildPlcTree(...args);
    },
  };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const { PlcNavigator } = await import('./PlcNavigator');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('PlcNavigator (Review M7 N15)', () => {
  it('rechnet den Baum nur bei sichtbarem Reiter und ist beim Einblenden aktuell', () => {
    const created = createDocumentState(buildGoldenPlc().snapshot);
    if (!created.ok) throw new Error(created.error.code);
    const state = created.value;
    const host = document.createElement('div');
    const root = createRoot(host);
    const show = (current: typeof state, visible: boolean): number => {
      act(() => {
        root.render(
          <PlcNavigator
            state={current}
            visible={visible}
            onReveal={() => undefined}
            onOpen={() => undefined}
          />,
        );
      });
      return host.querySelectorAll('[data-testid=navigator-plc-module]').length;
    };

    expect(show(state, false)).toBe(0);
    expect(show({ ...state }, false)).toBe(0);
    expect(builds.count).toBe(0);
    expect(show(state, true)).toBe(5);
    expect(builds.count).toBe(1);
    act(() => {
      root.unmount();
    });
  });
});
