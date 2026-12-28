/** M12 T9: was der Installationslauf löschen darf und wann er nicht beginnt. */
import { describe, expect, it } from 'vitest';
import {
  blockers,
  cleanupPlan,
  markerName,
  places,
  recordEntries,
  runCleanup,
  type CleanupIo,
  type Journal,
  type Place,
  type State,
} from '../scripts/installPlan';

const installDir = 'C:\\repo\\tmp\\m12\\install';
const spec = places(
  {
    localAppData: 'C:\\u\\Local',
    appData: 'C:\\u\\Roaming',
    desktop: 'C:\\u\\Desktop',
    programs: 'C:\\u\\Programs',
    commonDesktop: 'C:\\p\\Desktop',
    commonPrograms: 'C:\\p\\Programs',
  },
  installDir,
);
const startedAt = '2026-12-28T10:00:00.000Z';
const activeUntil = '2026-12-28T10:10:00.000Z';
const journal: Journal = { installDir, startedAt, activeUntil, entries: [] };
const inRun = '2026-12-28T10:05:00.000Z';
const later = '2026-12-29T09:00:00.000Z';
const window = { from: Date.parse(inRun) - 1000, to: Date.parse(inRun) + 1000 };
const record = (found: State): Journal => recordEntries(journal, found, new Date(activeUntil));

function state(found: Record<string, Partial<Place>>, processes: string[] = []): State {
  return {
    places: spec.map((place) => ({ ...place, present: place.id in found, ...found[place.id] })),
    processes,
  };
}

const own: Record<string, Partial<Place>> = {
  installKey: { values: { InstallLocation: installDir } },
  uninstallKey: { values: { UninstallString: `"${installDir}\\Uninstall ECAD Studio.exe"` } },
  progId: {},
  progIdCommand: { values: { '': `"${installDir}\\ECAD Studio.exe" "%1"` } },
  ext: { values: { '': 'ECADStudio.Project' } },
  installDir: { created: inRun },
  updaterDir: { entries: ['installer.exe'], created: inRun },
  userData: { created: inRun },
  desktopLink: { target: `${installDir}\\ECAD Studio.exe` },
  startLink: { target: `${installDir}\\ECAD Studio.exe` },
};
const ids = (list: readonly Place[]) => list.map((place) => place.id).sort();

describe('Vorprüfung', () => {
  it('beginnt nur, wenn jeder Ort frei ist und nichts läuft', () => {
    expect(blockers(state({}))).toEqual([]);
    for (const place of spec.filter((entry) => entry.blocking)) {
      expect(blockers(state({ [place.id]: {} })), place.id).toHaveLength(1);
    }
    expect(blockers(state({}, ['ECAD Studio.exe (PID 1)']))).toHaveLength(1);
  });
});

describe('Aufräumen', () => {
  it('löscht nichts, was nicht in der Liste neuer Einträge steht', () => {
    const plan = cleanupPlan(journal, state(own), installDir);
    expect(plan.remove).toEqual([]);
    expect(plan.refused.length).toBeGreaterThan(0);
  });

  it('löscht die eigenen Einträge; Benutzerdaten nur mit Nachweis aus demselben Lauf', () => {
    const all = state(own);
    const without = cleanupPlan(record(all), all, installDir);
    expect(ids(without.remove)).not.toContain('userData');
    expect(record(all).entries).not.toContain('userData');
    const plan = cleanupPlan(record(all), all, installDir, window);
    expect(ids(plan.remove)).toEqual(
      Object.keys(own)
        .filter((id) => id !== 'progIdCommand')
        .sort(),
    );
    expect(plan.refused).toEqual([]);
    const older = state({ ...own, userData: { created: startedAt } });
    expect(ids(cleanupPlan(record(older), older, installDir, window).remove)).not.toContain(
      'userData',
    );
  });

  it('weigert sich ganz, wenn ein Eintrag woandershin zeigt', () => {
    const listed = record(state(own));
    const changes: Record<string, Partial<Place>>[] = [
      { installKey: { values: { InstallLocation: 'C:\\echt' } } },
      { uninstallKey: { values: { UninstallString: '"C:\\echt\\u.exe"' } } },
      { progIdCommand: { values: { '': '"C:\\echt\\ECAD Studio.exe" "%1"' } } },
      { desktopLink: { target: 'C:\\echt\\ECAD Studio.exe' } },
      { startLink: { target: `${installDir}-zwei\\ECAD Studio.exe` } },
      { programsDefault: {} },
      { installDir: { created: later } },
      { updaterDir: { entries: ['installer.exe'], created: later } },
    ];
    for (const change of changes) {
      const plan = cleanupPlan(listed, state({ ...own, ...change }), installDir, window);
      expect(plan.remove, Object.keys(change)[0]).toEqual([]);
    }
  });

  it('lässt fremde Dateien und eine fremde .ecad-Zuordnung stehen', () => {
    const changed = state({
      ...own,
      ext: { values: { '': 'Fremd.Datei' } },
      updaterDir: { entries: ['installer.exe', 'fremd.txt'], created: inRun },
    });
    const plan = cleanupPlan(record(changed), changed, installDir);
    expect(ids(plan.remove)).not.toContain('ext');
    expect(ids(plan.remove)).not.toContain('updaterDir');
  });

  it('nimmt keine Liste eines anderen Zielordners', () => {
    expect(cleanupPlan(record(state(own)), state(own), 'C:\\anders').remove).toEqual([]);
  });
});

describe('Nachgestellter Ablauf', () => {
  /** Ein Rechner im Speicher: Deinstallieren und Löschen wirken auf `found`. */
  function machine(
    initial: Record<string, Partial<Place>>,
    options: { workLocked?: boolean } = {},
  ) {
    const found = { ...initial };
    const done = { uninstalled: false, removed: [] as string[], journalGone: false };
    const io: CleanupIo = {
      look: () => state(found),
      hasUninstaller: () => true,
      uninstall: () => {
        done.uninstalled = true;
        for (const id of Object.keys(found)) {
          if (id !== 'userData') Reflect.deleteProperty(found, id);
        }
        return Promise.resolve();
      },
      remove: (place) => {
        done.removed.push(place.id);
        Reflect.deleteProperty(found, place.id);
      },
      removeWork: () => {
        if (options.workLocked === true) throw new Error('EBUSY');
      },
      removeJournal: () => {
        done.journalGone = true;
      },
      say: () => undefined,
    };
    return { io, done, found };
  }
  // Abbruch nach Schritt 4: Die Liste steht, der Lauf hat nicht aufgeräumt.
  const listed = record(state(own));

  it('--cleanup deinstalliert den abgebrochenen Lauf und meldet den Benutzerordner nur', async () => {
    const pc = machine(own);
    const result = await runCleanup(listed, installDir, pc.io);
    expect(pc.done).toEqual({ uninstalled: true, removed: [], journalGone: true });
    expect(Object.keys(pc.found)).toEqual(['userData']);
    expect(result).toEqual({ left: [], refused: false });
  });

  it.each([
    [
      'nach richtiger Installation in den üblichen Ordner',
      {
        ...own,
        installKey: { values: { InstallLocation: 'C:\\u\\Local\\Programs\\ecad-studio' } },
        programsDefault: {},
      },
    ],
    [
      'nach richtiger Installation in denselben Ordner',
      {
        ...own,
        installDir: { created: later },
        desktopLink: { target: `${installDir}\\ECAD Studio.exe`, created: later },
      },
    ],
  ])('--cleanup rührt %s nichts an', async (_name, found) => {
    const pc = machine(found);
    const result = await runCleanup(listed, installDir, pc.io);
    expect(pc.done).toEqual({ uninstalled: false, removed: [], journalGone: false });
    expect(result.refused).toBe(true);
  });

  it('--cleanup erkennt eine rasche Neuinstallation an der fehlenden Marke, trotz alter Zeitstempel', async () => {
    const marked: Journal = { ...listed, marked: true };
    const kept = machine({ ...own, installDir: { created: inRun, entries: [markerName(marked)] } });
    await runCleanup(marked, installDir, kept.io);
    expect(kept.done.uninstalled).toBe(true);

    const replaced = machine({
      ...own,
      installDir: { created: inRun, entries: ['ECAD Studio.exe'] },
    });
    const result = await runCleanup(marked, installDir, replaced.io);
    expect(replaced.done).toEqual({ uninstalled: false, removed: [], journalGone: false });
    expect(result.refused).toBe(true);
  });

  it('scheitert das Deinstallieren, entfernt es nur nachweislich Eigenes und behält die Liste', async () => {
    const pc = machine({ ...own, ext: { values: { '': 'Fremd.Datei' } } });
    const io: CleanupIo = {
      ...pc.io,
      uninstall: () => Promise.reject(new Error('Zeitüberschreitung')),
    };
    const result = await runCleanup(listed, installDir, io);
    expect(pc.done.removed).not.toContain('ext');
    expect(pc.done.removed).not.toContain('userData');
    expect(pc.done.journalGone).toBe(false);
    expect(ids(result.left)).toEqual(['ext']);
  });

  it('lässt sich ein Eintrag nicht löschen, bleibt die Liste und der nächste Lauf holt ihn', async () => {
    const pc = machine({ installDir: { created: inRun }, userData: { created: inRun } });
    const io: CleanupIo = {
      ...pc.io,
      remove: () => {
        throw new Error('EBUSY');
      },
    };
    const result = await runCleanup(listed, installDir, io, window);
    expect(ids(result.left)).toEqual(['installDir', 'userData']);
    expect(pc.done.journalGone).toBe(false);
    await runCleanup(listed, installDir, pc.io);
    expect(pc.done).toEqual({ uninstalled: false, removed: ['installDir'], journalGone: true });
    expect(Object.keys(pc.found)).toEqual(['userData']);
  });

  it('entfernt die Liste auch, wenn nur der Temp-Ordner gesperrt ist', async () => {
    const pc = machine(own, { workLocked: true });
    await runCleanup(listed, installDir, pc.io, window);
    expect(pc.done).toEqual({ uninstalled: true, removed: ['userData'], journalGone: true });
  });

  it('ohne Nachweis bleibt der Benutzerordner auch im Lauf selbst', async () => {
    const pc = machine({ userData: { created: inRun } });
    await runCleanup(listed, installDir, pc.io);
    expect(pc.done.removed).toEqual([]);
  });
});
