import { protocol } from 'electron';
import { PluginScheme } from '../plugins/electronSandbox';
import { AppScheme } from './appUrls';

/**
 * Darf nur EINMAL laufen (ein zweiter Aufruf ersetzt den ersten) und muss vor `app.whenReady` geschehen. Welche
 * Sitzung ein Schema bedient, entscheidet erst `protocol.handle`: `app` nur die Standardsitzung, `ecad-plugin` nur
 * die Sandboxen.
 */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: AppScheme, privileges: { standard: true, secure: true } },
    { scheme: PluginScheme, privileges: { standard: true, secure: true } },
  ]);
}
