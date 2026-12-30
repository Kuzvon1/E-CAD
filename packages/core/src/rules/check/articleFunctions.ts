import type { CheckContext, Finding } from './context';

/**
 * Regeln zu Funktionen am Artikel (`ArticleFunctionRuleCodes`, ADR 0091). Platzhalter der Texte `ruleCheck.<Code>`:
 * - `article.contactsExceeded`: `device`, `connection`
 * - `article.connectionNameUnknown`: `device`, `connection`, `name` (nächster freier passender Kontakt)
 * - `article.contactKindMismatch`: `device`, `connection`
 * - `article.duplicateConnectionName`: `device`, `connection`, `count`
 * - `article.withoutFunctions`: `name` (Hersteller Bestellnummer)
 *
 * // M14: T6 – die Regeln melden noch nichts.
 */
type Check = (ctx: CheckContext) => Finding[];

export const checkArticleContactsExceeded: Check = () => [];
export const checkArticleConnectionNameUnknown: Check = () => [];
export const checkArticleContactKindMismatch: Check = () => [];
export const checkArticleDuplicateConnectionName: Check = () => [];
export const checkArticleWithoutFunctions: Check = () => [];
