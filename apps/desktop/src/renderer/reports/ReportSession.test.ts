import { computeConnectivity, createDocumentState } from '@ecad/core';
import type { DocumentState } from '@ecad/core/contracts';
import { buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import { reportModelBuilders, type ReportModelBuilders } from './reportModels';
import { ReportSession, type ReportDocumentSource } from './ReportSession';

function goldenState(): DocumentState {
  const r = createDocumentState(buildGoldenTerminalCableDocument());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function setup() {
  let state: DocumentState | null = goldenState();
  const listeners = new Set<() => void>();
  const source: ReportDocumentSource = {
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    get state() {
      return state;
    },
    get connectivity() {
      return state === null ? null : computeConnectivity(state);
    },
  };
  const timers: { cb: () => void; ms: number; cleared: boolean }[] = [];
  let builds = 0;
  const builders: ReportModelBuilders = {
    ...reportModelBuilders,
    terminalPlan: (...args) => {
      builds++;
      return reportModelBuilders.terminalPlan(...args);
    },
  };
  const session = new ReportSession({
    source,
    getContext: () => ({ projectInfo: null, language: 'de', translate: (k) => k }),
    builders,
    setTimer: (cb, ms) => {
      const timer = { cb, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  });
  const change = (next: DocumentState | null): void => {
    state = next;
    for (const l of [...listeners]) l();
  };
  const runTimers = (): void => {
    for (const t of timers.splice(0)) if (!t.cleared) t.cb();
  };
  return {
    session,
    change,
    runTimers,
    timers,
    listeners,
    builds: () => builds,
    current: () => state,
  };
}

describe('ReportSession', () => {
  it('berechnet erst beim Öffnen und abonniert das Dokument nur, solange das Fenster offen ist', () => {
    const s = setup();
    expect(s.session.getSnapshot()).toMatchObject({ open: false, preview: null });
    expect(s.listeners.size).toBe(0);
    s.session.open();
    expect(s.builds()).toBe(1);
    expect(s.session.getSnapshot().open).toBe(true);
    expect(s.session.getSnapshot().preview?.pages).toHaveLength(4);
    expect(s.listeners.size).toBe(1);
    s.session.close();
    expect(s.listeners.size).toBe(0);
    expect(s.session.getSnapshot()).toMatchObject({ open: false, preview: null });
    s.change(goldenState());
    s.runTimers();
    expect(s.builds()).toBe(1);
  });

  it('Dokumentänderungen: entprellt, mehrere Änderungen → eine Neuberechnung', () => {
    const s = setup();
    s.session.open();
    s.change(goldenState());
    s.change(goldenState());
    s.change(goldenState());
    expect(s.builds()).toBe(1);
    expect(s.timers.filter((t) => !t.cleared)).toHaveLength(1);
    expect(s.timers[0]?.ms).toBe(150);
    s.runTimers();
    expect(s.builds()).toBe(2);
    expect(s.session.getSnapshot().state).toBe(s.current());
    // gleicher Zustand (z. B. nur Auswahl geändert) → keine Neuberechnung
    s.change(s.current());
    expect(s.timers.filter((t) => !t.cleared)).toHaveLength(0);
  });

  it('Berichtswahl setzt den Filter zurück; ohne Projekt keine Vorschau', () => {
    const s = setup();
    s.session.open('terminalPlan');
    s.session.setDeviceIds(['x']);
    expect(s.session.getSnapshot().deviceIds).toEqual(['x']);
    s.session.setKind('cablePlan');
    expect(s.session.getSnapshot()).toMatchObject({ kind: 'cablePlan', deviceIds: null });
    expect(s.session.getSnapshot().preview?.kind).toBe('cablePlan');
    s.change(null);
    s.runTimers();
    expect(s.session.getSnapshot()).toMatchObject({ open: true, preview: null, state: null });
    expect(s.session.input()).toBeNull();
  });

  it('meldet Fehler der Berechnung, ohne zu werfen', () => {
    const errors: unknown[] = [];
    const state = goldenState();
    const session = new ReportSession({
      source: {
        subscribe: () => () => undefined,
        state,
        connectivity: computeConnectivity(state),
      },
      getContext: () => ({ projectInfo: null, language: 'de', translate: (k) => k }),
      builders: {
        ...reportModelBuilders,
        terminalPlan: () => {
          throw new Error('kaputt');
        },
      },
      onError: (cause) => errors.push(cause),
    });
    session.open();
    expect(errors).toHaveLength(1);
    expect(session.getSnapshot().preview).toBeNull();
  });
});
