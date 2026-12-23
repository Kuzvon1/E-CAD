/**
 * Integrationsliste M11 (docs/adr/0065–0070). Getrennt wie qualityModel.ts. Vom architect freigegeben, genau in diesem
 * Umfang (Aufgaben aus docs/plans/M11.md):
 *
 * T1 (core-engine), in EINEM Schritt mit Migration 11, vor allem anderen:
 *   document.ts    – `PageKinds` um `...DisciplinePageKinds`.
 *   symbol.ts      – `RepresentationKinds` um `...DisciplineRepresentationKinds`; Kommentar zu `representation`.
 *   device.ts      – `FunctionCategories` um `...DisciplineFunctionCategories`, `FunctionKinds` um
 *                    `...DisciplineFunctionKinds`.
 *   crossReference.ts – `DeviceCrossReference` erweitert `DeviceCrossReferenceExtension<RepresentationReference>`.
 *   projectJson.ts – `ProjectJsonDocumentVersion` 11.
 * T4 (core-engine): keine Änderung an `editing.ts`; die Zusätze für Makros sind intern in `planPaste`.
 * T3 (schematic-editor, Main) und T7 (import-export): `global.d.ts` und Preload auf `EcadRendererApiM11`; T7:
 *   ioWorker.ts – `IoWorkerTaskMap` erweitert `ExtensionWorkerTaskMap`.
 * T8 und T10 (schematic-editor, Oberfläche): documentIpc.ts – T8 hängt `...ExtensionMenuCommands` an
 *   `EditorMenuCommands`; T10 belegt die Einträge für Plugins und Skripte.
 * Jeweils am Ende. Keine neuen Entitäten, Regelcodes, Einstellungen oder Berichtsarten. In fremden Paketen nur
 * Platzhalterfälle (`// M11: T<n>`), damit alles kompiliert.
 */

/**
 * - `createMacro`: Auswahl als Makro speichern
 * - `manageMacros`: Makrobibliothek, von dort einfügen
 * - `managePlugins`: Plugins installieren, einschalten, entfernen
 * - `manageScripts`: Skripte schreiben und ausführen
 * Die Befehle der Plugins selbst stehen im Fenster „Erweiterungen“, nicht im nativen Menü.
 */
export const ExtensionMenuCommands = [
  'createMacro',
  'manageMacros',
  'managePlugins',
  'manageScripts',
] as const;
export type ExtensionMenuCommand = (typeof ExtensionMenuCommands)[number];
