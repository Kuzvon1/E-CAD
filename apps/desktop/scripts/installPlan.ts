/**
 * Reine Logik des Installationslaufs (M12 T9): welche Orte betrachtet werden, was „belegt“ heißt und was das
 * Aufräumen löschen darf. Liest und schreibt nichts.
 */
export const Guid = '81efb28d-e552-4090-a6be-bb42ade355fb';
export const ProgId = 'ECADStudio.Project';
export const ExeName = 'ECAD Studio.exe';
export const UninstallerName = 'Uninstall ECAD Studio.exe';

export interface Place {
  readonly id: string;
  readonly kind: 'key' | 'dir' | 'lnk';
  readonly path: string;
  readonly hive?: 'HKCU' | 'HKLM';
  readonly blocking: boolean;
  readonly present?: boolean;
  readonly values?: Readonly<Record<string, string>>;
  readonly entries?: readonly string[];
  readonly target?: string;
  readonly created?: string;
}
export interface State {
  readonly places: readonly Place[];
  readonly processes: readonly string[];
}
export interface Journal {
  readonly installDir: string;
  readonly startedAt: string;
  readonly entries: readonly string[];
}
export interface Folders {
  readonly localAppData: string;
  readonly appData: string;
  readonly desktop: string;
  readonly programs: string;
  readonly commonDesktop: string;
  readonly commonPrograms: string;
}

const Uninstall = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const Classes = 'Software\\Classes';

/** Orte, die das Aufräumen grundsätzlich anfassen darf, sofern der Lauf sie selbst angelegt hat. */
export const RemovableIds: readonly string[] = [
  'installKey',
  'uninstallKey',
  'progId',
  'ext',
  'installDir',
  'updaterDir',
  'userData',
  'desktopLink',
  'startLink',
];

/** `blocking`: Ist der Ort vor dem Lauf belegt, beginnt der Lauf nicht. */
export function places(folders: Folders, installDir: string): Place[] {
  const key = (id: string, hive: 'HKCU' | 'HKLM', path: string, blocking = true): Place => ({
    id,
    kind: 'key',
    hive,
    path,
    blocking,
  });
  const item = (id: string, kind: 'dir' | 'lnk', path: string): Place => ({
    id,
    kind,
    path,
    blocking: true,
  });
  const local = folders.localAppData;
  return [
    key('installKey', 'HKCU', `Software\\${Guid}`),
    key('installKeyBraced', 'HKCU', `Software\\{${Guid}}`),
    key('uninstallKey', 'HKCU', `${Uninstall}\\${Guid}`),
    key('uninstallKeyBraced', 'HKCU', `${Uninstall}\\{${Guid}}`),
    key('progId', 'HKCU', `${Classes}\\${ProgId}`),
    key('progIdCommand', 'HKCU', `${Classes}\\${ProgId}\\shell\\open\\command`, false),
    key('ext', 'HKCU', `${Classes}\\.ecad`),
    key('extOpenWith', 'HKCU', `${Classes}\\.ecad\\OpenWithProgids`, false),
    key('appsEntry', 'HKCU', `${Classes}\\Applications\\${ExeName}`, false),
    key('machineInstallKey', 'HKLM', `Software\\${Guid}`),
    key('machineUninstallKey', 'HKLM', `${Uninstall}\\${Guid}`),
    key('machineProgId', 'HKLM', `${Classes}\\${ProgId}`),
    key('machineExt', 'HKLM', `${Classes}\\.ecad`),
    item('installDir', 'dir', installDir),
    item('programsDefault', 'dir', `${local}\\Programs\\ecad-studio`),
    item('programsProduct', 'dir', `${local}\\Programs\\ECAD Studio`),
    item('updaterDir', 'dir', `${local}\\ecad-studio-updater`),
    item('userData', 'dir', `${folders.appData}\\ECAD Studio`),
    item('desktopLink', 'lnk', `${folders.desktop}\\ECAD Studio.lnk`),
    item('startLink', 'lnk', `${folders.programs}\\ECAD Studio.lnk`),
    item('commonDesktopLink', 'lnk', `${folders.commonDesktop}\\ECAD Studio.lnk`),
    item('commonStartLink', 'lnk', `${folders.commonPrograms}\\ECAD Studio.lnk`),
  ];
}

/** Gründe, nicht zu beginnen. `state` ist das Ergebnis der Bestandsaufnahme. */
export function blockers(state: State): string[] {
  return [
    ...state.places
      .filter((place) => place.blocking && place.present)
      .map((place) => `belegt: ${describePlace(place)}`),
    ...state.processes.map((name) => `läuft: ${name}`),
  ];
}

export function describePlace(place: Place): string {
  return place.hive === undefined ? place.path : `${place.hive}\\${place.path}`;
}

const lower = (text: string | undefined): string => (text ?? '').toLowerCase();
const inside = (path: string | undefined, dir: string): boolean =>
  lower(path).startsWith(`${lower(dir)}\\`);

/** Gehört der Eintrag nachweislich zu diesem Lauf? Rückgabe: Grund der Weigerung oder `null`. */
function refusal(place: Place, state: State, installDir: string, startedAt: string): string | null {
  const byId = (id: string) => state.places.find((entry) => entry.id === id);
  switch (place.id) {
    case 'installKey':
      return lower(place.values?.['InstallLocation']) === lower(installDir)
        ? null
        : 'InstallLocation zeigt nicht auf den Zielordner des Laufs';
    case 'uninstallKey':
      return lower(place.values?.['UninstallString']).includes(`${lower(installDir)}\\`)
        ? null
        : 'UninstallString zeigt nicht auf den Zielordner des Laufs';
    case 'progId':
      return lower(byId('progIdCommand')?.values?.['']).includes(`${lower(installDir)}\\`)
        ? null
        : 'Öffnen-Befehl zeigt nicht auf den Zielordner des Laufs';
    case 'ext': {
      const value = place.values?.[''];
      return value === undefined || value === ProgId ? null : `.ecad gehört jetzt „${value}“`;
    }
    case 'desktopLink':
    case 'startLink':
      return inside(place.target, installDir) ? null : 'Verknüpfung zeigt woandershin';
    case 'updaterDir':
      return (place.entries ?? []).every((name) => lower(name) === 'installer.exe')
        ? null
        : 'Ordner enthält fremde Dateien';
    case 'userData':
      return Date.parse(place.created ?? '') >= Date.parse(startedAt)
        ? null
        : 'Ordner ist älter als der Lauf';
    case 'installDir':
      return lower(place.path) === lower(installDir) ? null : 'anderer Ordner';
    default:
      return 'Ort wird nie gelöscht';
  }
}

/** Was darf gelöscht werden: nur Einträge aus der Liste neuer Einträge, die noch nachweislich eigene sind. */
export function cleanupPlan(
  journal: Journal,
  state: State,
  installDir: string,
): { remove: Place[]; refused: string[] } {
  const remove: Place[] = [];
  const refused: string[] = [];
  if (lower(journal.installDir) !== lower(installDir)) {
    return { remove, refused: ['Die Liste stammt von einem anderen Zielordner'] };
  }
  for (const place of state.places) {
    if (!place.present || !RemovableIds.includes(place.id)) continue;
    if (!journal.entries.includes(place.id)) {
      refused.push(`${describePlace(place)}: nicht in der Liste dieses Laufs`);
      continue;
    }
    const reason = refusal(place, state, installDir, journal.startedAt);
    if (reason === null) remove.push(place);
    else refused.push(`${describePlace(place)}: ${reason}`);
  }
  return { remove, refused };
}

/** Neue Liste: vorhandene Einträge plus alles Löschbare, das jetzt da ist; `userData` nur auf Ansage. */
export function recordEntries(
  journal: Journal,
  state: State,
  { userData = false }: { readonly userData?: boolean } = {},
): Journal {
  const present = state.places
    .filter((place) => place.present && RemovableIds.includes(place.id))
    .map((place) => place.id)
    .filter((id) => id !== 'userData' || userData);
  return { ...journal, entries: [...new Set([...journal.entries, ...present])] };
}

/** Abweichungen nach der Installation gegenüber der Tabelle in ADR 0071. */
export function installDeviations(state: State, installDir: string, version: string): string[] {
  const found: string[] = [];
  const byId = (id: string) => state.places.find((entry) => entry.id === id);
  const need = (ok: boolean, text: string): void => {
    if (!ok) found.push(text);
  };
  for (const id of RemovableIds.filter((entry) => entry !== 'userData')) {
    need(byId(id)?.present === true, `fehlt: ${id}`);
  }
  const exe = `${installDir}\\${ExeName}`;
  const uninstall = byId('uninstallKey')?.values ?? {};
  need(
    lower(byId('installKey')?.values?.['InstallLocation']) === lower(installDir),
    'InstallLocation',
  );
  need(uninstall['DisplayVersion'] === version, `DisplayVersion ${uninstall['DisplayVersion']}`);
  need(uninstall['Publisher'] === 'ECAD Studio', `Publisher ${uninstall['Publisher']}`);
  const command = byId('progIdCommand')?.values?.[''];
  need(lower(command) === lower(`"${exe}" "%1"`), `Öffnen-Befehl: ${command}`);
  need(byId('ext')?.values?.[''] === ProgId, '.ecad zeigt nicht auf die ProgID');
  for (const id of ['desktopLink', 'startLink']) {
    need(lower(byId(id)?.target) === lower(exe), `${id}: Ziel ${byId(id)?.target}`);
  }
  for (const place of state.places) {
    const allowed = [...RemovableIds, 'progIdCommand', 'extOpenWith', 'appsEntry'];
    need(!place.present || allowed.includes(place.id), `unerwartet: ${describePlace(place)}`);
  }
  return found;
}
