/**
 * Contracts von ECAD Studio: Schnittstellen zwischen Paketen und Prozessen.
 * Nur Typen und Konstanten, keine Logik. Änderungen erfolgen durch den architect-Agent
 * (bzw. abgestimmt mit ihm) und sind in docs/ARCHITECTURE.md dokumentiert.
 */
export * from './result';
export * from './errors';
export * from './logger';
export * from './project';
export * from './migration';
export * from './persistence';
export * from './ipc';
