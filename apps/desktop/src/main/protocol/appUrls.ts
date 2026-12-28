/** Adressen der eigenen Oberfläche (ADR 0072). Ohne Electron, damit auch die Herkunftsprüfung testbar bleibt. */
export const AppScheme = 'app';
export const AppHost = 'ecad';
export const AppIndexUrl = `${AppScheme}://${AppHost}/index.html`;

/** true für `app://ecad/…` ohne Anmeldedaten und Port. */
export function isAppUrl(url: URL): boolean {
  return url.protocol === `${AppScheme}:` && url.host === AppHost && url.username === '';
}
