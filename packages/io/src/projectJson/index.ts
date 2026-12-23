// M9 T2: Projekt als JSON-Ordner für Git, ADR 0054.
export { writeProjectJson } from './write';
export { readProjectJson } from './read';
export { upgradeProjectContent, allowedMissingFiles } from './upgrade';
