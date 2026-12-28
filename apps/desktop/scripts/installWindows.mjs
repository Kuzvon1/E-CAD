/**
 * Zugriff des Installationslaufs auf Windows: Bestandsaufnahme (nur lesend) und das gezielte Entfernen. Angaben gehen
 * über Umgebungsvariablen an PowerShell, nichts wird in den Skripttext eingesetzt.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const PowerShell = join(
  process.env['SystemRoot'] ?? 'C:\\Windows',
  'System32/WindowsPowerShell/v1.0/powershell.exe',
);

export function powershell(script, env = {}) {
  const run = spawnSync(
    PowerShell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`,
    ],
    { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60_000, windowsHide: true },
  );
  if (run.status !== 0) throw new Error(`PowerShell: ${run.stderr || String(run.error)}`);
  return run.stdout.trim();
}

export function knownFolders() {
  return JSON.parse(
    powershell(`
      $f = { param($n) [Environment]::GetFolderPath($n) }
      @{ localAppData = & $f 'LocalApplicationData'; appData = & $f 'ApplicationData'
         desktop = & $f 'DesktopDirectory'; programs = & $f 'Programs'
         commonDesktop = & $f 'CommonDesktopDirectory'; commonPrograms = & $f 'CommonPrograms'
      } | ConvertTo-Json -Compress`),
  );
}

const Inventory = `
  $spec = $env:ECAD_SPEC | ConvertFrom-Json
  $shell = New-Object -ComObject WScript.Shell
  $places = foreach ($p in $spec) {
    $r = @{ id = $p.id; present = $false }
    if ($p.kind -eq 'key') {
      $view = [Microsoft.Win32.RegistryView]::Registry64
      $hive = if ($p.hive -eq 'HKLM') { 'LocalMachine' } else { 'CurrentUser' }
      $views = @($view)
      if ($p.hive -eq 'HKLM') { $views += [Microsoft.Win32.RegistryView]::Registry32 }
      foreach ($v in $views) {
        $key = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $v).OpenSubKey($p.path, $false)
        if ($null -ne $key) {
          $r.present = $true
          $values = @{}
          foreach ($n in $key.GetValueNames()) { $values[$n] = [string]$key.GetValue($n) }
          $r.values = $values
          $key.Close()
          break
        }
      }
    } elseif (Test-Path -LiteralPath $p.path) {
      $item = Get-Item -LiteralPath $p.path -Force
      $r.present = $true
      $r.created = $item.CreationTimeUtc.ToString('o')
      if ($p.kind -eq 'dir') {
        $r.entries = @(Get-ChildItem -LiteralPath $p.path -Force | ForEach-Object { $_.Name })
      } else {
        $r.target = $shell.CreateShortcut($p.path).TargetPath
      }
    }
    $r
  }
  $processes = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'ECAD Studio*' -or $_.Name -like 'Uninstall ECAD*' } | ForEach-Object { $_.Name + ' (PID ' + $_.ProcessId + ')' })
  $updaters = @(Get-ChildItem -LiteralPath $env:ECAD_LOCAL -Directory -Filter '*-updater' -Force -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
  @{ places = @($places); processes = $processes; updaters = $updaters } | ConvertTo-Json -Depth 5 -Compress`;

/** Bestandsaufnahme zu `spec` (aus `places()`). Schreibt nichts. */
export function inventory(spec, localAppData) {
  const raw = JSON.parse(
    powershell(Inventory, { ECAD_SPEC: JSON.stringify(spec), ECAD_LOCAL: localAppData }),
  );
  const found = new Map(raw.places.map((place) => [place.id, place]));
  return {
    places: spec.map((place) => ({ ...place, ...found.get(place.id) })),
    processes: raw.processes,
    updaters: raw.updaters,
  };
}

const RemoveKey = `
  [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($env:ECAD_KEY, $false)`;

// `.ecad`: nur die eigenen Werte, Schlüssel nur, wenn danach nichts mehr darin steht.
const RemoveExtension = `
  $root = [Microsoft.Win32.Registry]::CurrentUser
  $ext = $root.OpenSubKey($env:ECAD_KEY, $true)
  if ($null -ne $ext) {
    if ($ext.GetValue('') -eq $env:ECAD_PROGID) { $ext.DeleteValue('', $false) }
    $with = $ext.OpenSubKey('OpenWithProgids', $true)
    if ($null -ne $with) {
      $with.DeleteValue($env:ECAD_PROGID, $false)
      $empty = $with.ValueCount -eq 0 -and $with.SubKeyCount -eq 0
      $with.Close()
      if ($empty) { $ext.DeleteSubKey('OpenWithProgids', $false) }
    }
    $empty = $ext.ValueCount -eq 0 -and $ext.SubKeyCount -eq 0
    $ext.Close()
    if ($empty) { $root.DeleteSubKey($env:ECAD_KEY, $false) }
  }`;

export function removeRegistry(place, progId) {
  if (place.hive !== 'HKCU') throw new Error('nur HKCU wird verändert');
  powershell(place.id === 'ext' ? RemoveExtension : RemoveKey, {
    ECAD_KEY: place.path,
    ECAD_PROGID: progId,
  });
}

/** Fenstertitel eines Prozesses; leer, solange es keines gibt. */
export function windowTitle(pid) {
  return powershell(
    `(Get-Process -Id ([int]$env:ECAD_PID) -ErrorAction SilentlyContinue).MainWindowTitle`,
    { ECAD_PID: String(pid) },
  );
}

export function closeWindow(pid) {
  powershell(
    `$p = Get-Process -Id ([int]$env:ECAD_PID) -ErrorAction SilentlyContinue; if ($p) { [void]$p.CloseMainWindow() }`,
    { ECAD_PID: String(pid) },
  );
}
