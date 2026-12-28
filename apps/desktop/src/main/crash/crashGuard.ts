/** Nach zwei Abstürzen des Fensters innerhalb einer Minute gibt es kein weiteres Angebot zum Neuladen. */
export const CrashWindowMs = 60_000;
const MaxOffers = 2;

export function createCrashGuard(now: () => number = Date.now): { shouldOfferReload(): boolean } {
  let crashes: number[] = [];
  return {
    shouldOfferReload() {
      const time = now();
      crashes = crashes.filter((earlier) => time - earlier < CrashWindowMs);
      crashes.push(time);
      return crashes.length <= MaxOffers;
    },
  };
}
