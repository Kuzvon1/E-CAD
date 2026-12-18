/**
 * Ergebnis-Typ für erwartbare Fehler (Datei fehlt, Schema zu neu, Abbruch durch Anwender …).
 * Erwartbare Fehler werden NICHT geworfen, sondern als `Err` zurückgegeben.
 * Exceptions sind Programmierfehlern vorbehalten.
 *
 * Der Typ ist serialisierbar (structured clone), damit er unverändert über IPC laufen kann,
 * solange `T` und `E` serialisierbar sind.
 */
export interface Ok<T> {
  readonly ok: true;
  readonly value: T;
}

export interface Err<E> {
  readonly ok: false;
  readonly error: E;
}

export type Result<T, E> = Ok<T> | Err<E>;

/** Asynchrones Ergebnis; alle Persistenz- und IPC-Operationen sind async. */
export type AsyncResult<T, E> = Promise<Result<T, E>>;
