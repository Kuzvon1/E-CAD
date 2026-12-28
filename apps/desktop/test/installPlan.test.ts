/** M12 T9: was der Installationslauf löschen darf und wann er nicht beginnt. */
import { describe, expect, it } from 'vitest';
import {
  blockers,
  cleanupPlan,
  places,
  recordEntries,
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
const journal: Journal = { installDir, startedAt, entries: [] };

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
  installDir: {},
  updaterDir: { entries: ['installer.exe'] },
  userData: { created: '2026-12-28T10:05:00.000Z' },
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

  it('löscht die eigenen Einträge; Benutzerdaten nur, wenn ausdrücklich aufgenommen', () => {
    const all = state(own);
    const without = cleanupPlan(recordEntries(journal, all), all, installDir);
    expect(ids(without.remove)).not.toContain('userData');
    const plan = cleanupPlan(recordEntries(journal, all, { userData: true }), all, installDir);
    expect(ids(plan.remove)).toEqual(
      Object.keys(own)
        .filter((id) => id !== 'progIdCommand')
        .sort(),
    );
    expect(plan.refused).toEqual([]);
  });

  it('weigert sich, wenn ein Eintrag inzwischen woandershin zeigt', () => {
    const listed = recordEntries(journal, state(own), { userData: true });
    const foreign = state({
      installKey: { values: { InstallLocation: 'C:\\echt' } },
      uninstallKey: { values: { UninstallString: '"C:\\echt\\u.exe"' } },
      progId: {},
      progIdCommand: { values: { '': '"C:\\echt\\ECAD Studio.exe" "%1"' } },
      ext: { values: { '': 'Fremd.Datei' } },
      updaterDir: { entries: ['installer.exe', 'fremd.txt'] },
      userData: { created: '2025-01-01T00:00:00.000Z' },
      desktopLink: { target: 'C:\\echt\\ECAD Studio.exe' },
      startLink: { target: `${installDir}-zwei\\ECAD Studio.exe` },
    });
    const plan = cleanupPlan(listed, foreign, installDir);
    expect(plan.remove).toEqual([]);
    expect(plan.refused).toHaveLength(8);
  });

  it('nimmt keine Liste eines anderen Zielordners', () => {
    const listed = recordEntries(journal, state(own));
    expect(cleanupPlan(listed, state(own), 'C:\\anders').remove).toEqual([]);
  });
});
