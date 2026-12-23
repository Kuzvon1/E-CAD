import type { EntityId } from '../../contracts/document';
import type { ErrorParams } from '../../contracts/errors';
import type { RuleMessage } from '../../contracts/ruleCheck';
import type { RuleCheckEvaluation, RuleException } from '../../contracts/ruleConfig';

/** Kanonisches JSON der Meldungsparameter (Schlüssel sortiert), Inhalt von `RuleException.params`. */
export function ruleExceptionParams(params: ErrorParams): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  );
}

export interface AppliedExceptions {
  readonly open: readonly RuleMessage[];
  readonly excepted: RuleCheckEvaluation['excepted'];
  readonly changedExceptionIds: readonly EntityId[];
  readonly unusedExceptionIds: readonly EntityId[];
}

/**
 * Eine Ausnahme gilt für genau einen Befund: gleicher Schlüssel und gleiche Parameter (ADR 0058).
 * `checkable` grenzt die als unbenutzt gemeldeten Ausnahmen ein: Ist die Regel ausgeschaltet oder nicht
 * vollständig geprüft, sagt ein fehlender Befund nichts.
 */
export function applyRuleExceptions(
  messages: readonly RuleMessage[],
  exceptions: readonly RuleException[],
  checkable: (exception: RuleException) => boolean = () => true,
): AppliedExceptions {
  const byKey = new Map(exceptions.map((e) => [e.key, e]));
  const open: RuleMessage[] = [];
  const excepted: { message: RuleMessage; exceptionId: EntityId }[] = [];
  const changed: EntityId[] = [];
  const found = new Set<EntityId>();
  for (const message of messages) {
    const exception = byKey.get(message.key);
    if (exception === undefined) {
      open.push(message);
      continue;
    }
    found.add(exception.id);
    if (
      exception.code === message.code &&
      exception.params === ruleExceptionParams(message.params)
    ) {
      excepted.push({ message, exceptionId: exception.id });
    } else {
      open.push(message);
      changed.push(exception.id);
    }
  }
  const unused = exceptions.filter((e) => !found.has(e.id) && checkable(e)).map((e) => e.id);
  return {
    open,
    excepted,
    changedExceptionIds: changed.sort(),
    unusedExceptionIds: unused.sort(),
  };
}
