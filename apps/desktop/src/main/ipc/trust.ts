/**
 * Herkunftsprüfung für IPC-Absender und Netzwerkzugriffe (ADR 0004).
 * Rein funktional (ohne Electron), damit testbar.
 */
export interface TrustConfig {
  /** Dev-Server-URL (nur im Dev-Modus), sonst `undefined`. */
  readonly devServerUrl?: string | undefined;
  /** `file://`-URL der gebauten index.html. */
  readonly rendererFileUrl: string;
}

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** true, wenn `url` die eigene Renderer-Seite ist (Hash/Query ignoriert). */
export function isTrustedRendererUrl(url: string, config: TrustConfig): boolean {
  const candidate = parse(url);
  if (candidate === null) return false;
  if (config.devServerUrl !== undefined) {
    const dev = parse(config.devServerUrl);
    return candidate.origin !== 'null' && candidate.origin === dev?.origin;
  }
  const file = parse(config.rendererFileUrl);
  return (
    file !== null &&
    candidate.protocol === 'file:' &&
    candidate.pathname.toLowerCase() === file.pathname.toLowerCase()
  );
}

/** Offline-first: erlaubt nur lokale Schemata, im Dev-Modus zusätzlich den Dev-Server. */
export function isAllowedRequestUrl(url: string, devServerUrl?: string): boolean {
  const candidate = parse(url);
  if (candidate === null) return false;
  if (['file:', 'data:', 'blob:', 'devtools:'].includes(candidate.protocol)) {
    return true;
  }
  if (devServerUrl !== undefined) {
    const dev = parse(devServerUrl);
    if (candidate.host === dev?.host) {
      return ['http:', 'https:', 'ws:', 'wss:'].includes(candidate.protocol);
    }
  }
  return false;
}
