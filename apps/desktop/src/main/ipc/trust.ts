/**
 * Herkunftsprüfung für IPC-Absender und Netzwerkzugriffe (ADR 0004, 0072).
 * Rein funktional (ohne Electron), damit testbar.
 */
import { AppIndexUrl, isAppUrl } from '../protocol/appUrls';

export interface TrustConfig {
  /** Dev-Server-URL (nur im Dev-Modus), sonst `undefined`. */
  readonly devServerUrl?: string | undefined;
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
  // Nur die Hauptseite: das Handbuchfenster (`manual.html`) ist kein zulässiger IPC-Absender.
  return isAppUrl(candidate) && candidate.pathname === new URL(AppIndexUrl).pathname;
}

/** Offline-first: erlaubt nur eigene und lokale Schemata (kein `file:`), im Dev-Modus den Dev-Server. */
export function isAllowedRequestUrl(url: string, devServerUrl?: string): boolean {
  const candidate = parse(url);
  if (candidate === null) return false;
  if (isAppUrl(candidate) || ['data:', 'blob:', 'devtools:'].includes(candidate.protocol)) {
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
