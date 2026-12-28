/**
 * Installationslauf (M12 T9, ADR 0071). Aufruf:
 *
 *   node apps/desktop/scripts/installRun.mjs --inventory   Bestandsaufnahme, liest nur
 *   node apps/desktop/scripts/installRun.mjs --dry-run     Plan und Vorprüfung, liest nur
 *   node apps/desktop/scripts/installRun.mjs --run         installiert, prüft, deinstalliert
 *   node apps/desktop/scripts/installRun.mjs --cleanup     räumt nach einem abgebrochenen Lauf auf
 *   Zusatz --without-window: ohne den Doppelklick (kein sichtbares Fenster).
 *
 * `--run` schreibt in Startmenü, Desktop, HKCU und `%LOCALAPPDATA%`: nur mit ausdrücklichem Auftrag starten.
 * Belegt irgendein Ort schon etwas, endet der Lauf, bevor er schreibt. Gelöscht wird nur, was in der eigenen Liste
 * neuer Einträge (`tmp/m12/install-run/journal.json`) steht.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  blockers,
  cleanupPlan,
  describePlace,
  ExeName,
  installDeviations,
  places,
  ProgId,
  recordEntries,
  RemovableIds,
  UninstallerName,
} from './installPlan.ts';
import {
  closeWindow,
  inventory,
  knownFolders,
  removeRegistry,
  windowTitle,
} from './installWindows.mjs';

const appDir = resolve(import.meta.dirname, '..');
const repo = resolve(appDir, '../..');
const installDir = join(repo, 'tmp', 'm12', 'install');
const runDir = join(repo, 'tmp', 'm12', 'install-run');
const journalFile = join(runDir, 'journal.json');
const logFile = join(runDir, 'protokoll.txt');
const { version } = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
const setup = join(appDir, 'release', `ECAD Studio Setup ${version}.exe`);

const args = process.argv.slice(2);
const mode = ['--inventory', '--dry-run', '--run', '--cleanup'].find((m) => args.includes(m));
const withoutWindow = args.includes('--without-window');

let logging = false;
function say(text) {
  process.stdout.write(`${text}\n`);
  if (logging) writeFileSync(logFile, `${text}\n`, { flag: 'a' });
}

const folders = knownFolders();
const spec = places(folders, installDir);
const look = () => inventory(spec, folders.localAppData);
const byId = (state, id) => state.places.find((place) => place.id === id);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(check, timeoutMs, what) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (check()) return;
    if (Date.now() > end) throw new Error(`Zeitüberschreitung: ${what}`);
    await sleep(500);
  }
}

function print(state) {
  for (const place of state.places) {
    const mark = place.present ? (place.blocking ? 'BELEGT' : 'da    ') : 'frei  ';
    say(`  ${mark}  ${describePlace(place)}`);
  }
  say(`  *-updater in %LOCALAPPDATA%: ${state.updaters.join(', ') || 'keine'}`);
  say(`  laufende Prozesse: ${state.processes.join(', ') || 'keine'}`);
}

const readJournal = () => JSON.parse(readFileSync(journalFile, 'utf8'));
const writeJournal = (journal) => {
  writeFileSync(journalFile, `${JSON.stringify(journal, null, 2)}\n`);
};
function record(options) {
  const state = look();
  writeJournal(recordEntries(readJournal(), state, options));
  return state;
}

/** Umgebung wie auf einem PC ohne Entwicklungswerkzeuge. */
function cleanEnv(temp) {
  const windows = process.env['SystemRoot'] ?? 'C:\\Windows';
  const keep = [
    'SystemRoot',
    'SystemDrive',
    'windir',
    'ComSpec',
    'APPDATA',
    'LOCALAPPDATA',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'USERNAME',
    'USERDOMAIN',
    'ProgramData',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'CommonProgramFiles',
    'PUBLIC',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
  ];
  const env = Object.fromEntries(
    keep.filter((name) => process.env[name] !== undefined).map((n) => [n, process.env[n]]),
  );
  env['PATH'] = [join(windows, 'System32'), windows, join(windows, 'System32', 'Wbem')].join(';');
  env['TEMP'] = temp;
  env['TMP'] = temp;
  return env;
}

function runSetup() {
  // `/D` steht zuletzt und ohne Anführungszeichen (NSIS); deshalb unverändert durchgereichte Argumente.
  const run = spawnSync(setup, ['/S', `/D=${installDir}`], {
    argv0: `"${setup}"`,
    windowsVerbatimArguments: true,
    timeout: 300_000,
  });
  if (run.status !== 0) throw new Error(`Setup endete mit ${String(run.status ?? run.error)}`);
}

async function uninstall() {
  const exe = join(installDir, UninstallerName);
  const run = spawnSync(exe, ['/currentuser', '/S'], { timeout: 120_000 });
  if (run.status !== 0) throw new Error(`Uninstall endete mit ${String(run.status ?? run.error)}`);
  // Der Deinstallierer arbeitet aus einer Kopie im Temp-Ordner weiter.
  await until(
    () => {
      const state = look();
      return ['installKey', 'uninstallKey', 'installDir'].every((id) => !byId(state, id).present);
    },
    120_000,
    'Deinstallation',
  );
  await sleep(2000);
}

/** Entfernt die eigenen Einträge; meldet, was bleibt. */
async function cleanup(work) {
  let state = look();
  const journal = readJournal();
  const own = byId(state, 'installKey').values?.InstallLocation?.toLowerCase();
  if (own === installDir.toLowerCase() && existsSync(join(installDir, UninstallerName))) {
    try {
      await uninstall();
    } catch (cause) {
      say(`Aufräumen: ${cause.message}`);
    }
    state = look();
  }
  const { remove, refused } = cleanupPlan(journal, state, installDir);
  for (const place of remove) {
    say(`Entfernt (Rest): ${describePlace(place)}`);
    try {
      if (place.kind === 'key') removeRegistry(place, ProgId);
      else if (place.kind === 'lnk') unlinkSync(place.path);
      else rmSync(place.path, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch (cause) {
      say(`  misslungen: ${cause.message}`);
    }
  }
  for (const line of refused) say(`NICHT entfernt: ${line}`);
  if (work !== null) rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  const left = look().places.filter((place) => place.present && place.blocking);
  if (left.length === 0) {
    rmSync(journalFile);
    say('Aufgeräumt: kein Ort mehr belegt.');
  } else {
    for (const place of left) say(`ÜBRIG: ${describePlace(place)}`);
    process.exitCode = 1;
  }
}

function step(title) {
  say(`\n== ${title}`);
}

function check(state) {
  const found = installDeviations(state, installDir, version);
  if (found.length > 0) throw new Error(`Abweichungen: ${found.join('; ')}`);
  say('  alle Einträge wie erwartet');
}

async function doubleClick(temp, work, env) {
  const source = readdirSync(temp)
    .filter((name) => name.startsWith('ecad-self-test-'))
    .map((name) => join(temp, name, 'self-test.ecad'))
    .find((file) => existsSync(file));
  if (source === undefined) throw new Error('keine Testdatei aus dem Selbsttest');
  const file = join(work, 'Doppelklick Test.ecad');
  copyFileSync(source, file);
  const command = byId(look(), 'progIdCommand').values[''];
  const parts = /^"([^"]+)" "%1"$/.exec(command);
  if (parts === null) throw new Error(`unerwarteter Öffnen-Befehl: ${command}`);
  say('  Jetzt öffnet sich für einige Sekunden ein Fenster von ECAD Studio. Bitte nicht anfassen.');
  const started = Date.now();
  const app = spawn(parts[1], [file], { env, cwd: work, stdio: 'ignore' });
  let exited = false;
  app.on('exit', () => (exited = true));
  try {
    await until(
      () => windowTitle(app.pid).includes('Doppelklick Test'),
      60_000,
      'Projekt im Fenstertitel',
    );
    say(`  Projekt geöffnet nach ${String(Date.now() - started)} ms (samt Abfrage)`);
    closeWindow(app.pid);
    await until(() => exited, 30_000, 'Programmende');
    say('  Programm normal beendet');
  } finally {
    // Nur der selbst gestartete Prozess samt Kindern.
    if (!exited) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']);
  }
}

async function run() {
  if (!existsSync(setup)) throw new Error(`Installer fehlt: ${setup}`);
  if (existsSync(journalFile))
    throw new Error('Liste eines früheren Laufs vorhanden: erst --cleanup');
  const before = look();
  const reasons = blockers(before);
  if (reasons.length > 0) {
    for (const reason of reasons) say(reason);
    say('Abbruch vor dem ersten Schreiben.');
    process.exitCode = 2;
    return;
  }
  mkdirSync(runDir, { recursive: true });
  logging = true;
  writeFileSync(logFile, '');
  writeJournal({ installDir, startedAt: new Date().toISOString(), entries: [] });
  const work = mkdtempSync(join(tmpdir(), 'ecad-install-run-'));
  const temp = join(work, 'temp');
  mkdirSync(temp);
  const env = cleanEnv(temp);
  try {
    step(
      `1 Bestandsaufnahme (Setup SHA-256 ${createHash('sha256').update(readFileSync(setup)).digest('hex')})`,
    );
    print(before);
    step('2 Stille Installation');
    runSetup();
    check(record());

    step('3 Selbsttest der installierten Fassung');
    const result = join(work, 'selbsttest.json');
    const test = spawnSync(join(installDir, ExeName), [`--self-test=${result}`], {
      env,
      cwd: work,
      timeout: 120_000,
    });
    const report = JSON.parse(readFileSync(result, 'utf8'));
    for (const c of report.checks) say(`  ${c.ok ? 'ok ' : 'NOK'} ${c.check}: ${c.detail}`);
    if (test.status !== 0 || !report.ok) throw new Error('Selbsttest nicht bestanden');

    step('4 Doppelklick auf eine .ecad-Datei');
    if (withoutWindow) say('  ausgelassen (--without-window)');
    else {
      try {
        await doubleClick(temp, work, env);
      } finally {
        record({ userData: true });
      }
    }

    step('5 Darüberinstallieren');
    const marker = join(folders.appData, 'ECAD Studio', 'install-run-marker.txt');
    const keeps = readJournal().entries.includes('userData');
    if (keeps) writeFileSync(marker, 'bleibt\n');
    runSetup();
    check(record());
    if (keeps && !existsSync(marker)) throw new Error('Benutzerdaten nach Neuinstallation weg');
    say(keeps ? '  Benutzerdaten erhalten' : '  Benutzerdaten nicht geprüft (kein Ordner)');

    step('6 Deinstallieren');
    await uninstall();
    const after = look();
    const left = after.places.filter((place) => place.present && place.blocking);
    for (const place of left) say(`  noch da: ${describePlace(place)}`);
    const unexpected = left.filter((place) => place.id !== 'userData');
    if (unexpected.length > 0) throw new Error('Reste nach der Deinstallation');
    if (keeps && !existsSync(marker)) throw new Error('Benutzerdaten beim Deinstallieren gelöscht');
    say('\nERGEBNIS: Schritte 1 bis 6 ohne Abweichung.');
  } catch (cause) {
    say(`\nERGEBNIS: ABGEBROCHEN – ${cause.message}`);
    process.exitCode = 1;
    record();
  } finally {
    step('Aufräumen');
    await cleanup(work);
  }
}

if (process.platform !== 'win32') throw new Error('nur Windows');
if (mode === undefined) {
  say('Modus fehlt: --inventory, --dry-run, --run oder --cleanup');
  process.exitCode = 2;
} else if (mode === '--inventory') {
  print(look());
} else if (mode === '--dry-run') {
  const state = look();
  print(state);
  say(`\nInstaller: ${setup} (${existsSync(setup) ? 'vorhanden' : 'FEHLT'})`);
  say(`Zielordner: ${installDir}`);
  say(`Protokoll und Liste: ${runDir}`);
  say(
    `--run würde anlegen: ${RemovableIds.map((id) => describePlace(byId(state, id))).join('\n  ')}`,
  );
  const reasons = blockers(state);
  say(
    reasons.length === 0
      ? '\nVorprüfung: frei, --run würde beginnen.'
      : `\nVorprüfung: --run würde abbrechen:\n  ${reasons.join('\n  ')}`,
  );
} else if (mode === '--run') {
  await run();
} else if (!existsSync(journalFile)) {
  say('Keine Liste eines früheren Laufs: nichts zu tun.');
} else {
  logging = true;
  await cleanup(null);
}
