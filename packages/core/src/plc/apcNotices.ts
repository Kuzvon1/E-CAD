import type { PlcApcNotice } from '../contracts/plcApc';

/** Sammelt Hinweise je Code (Anzahl und die ersten Bezüge); Ausgabe in der Reihenfolge der Codeliste. */
export function createNotices<Code extends string>(codes: readonly Code[]) {
  const found = new Map<
    Code,
    { count: number; examples: string[]; params: PlcApcNotice<Code>['params'] }
  >();
  return {
    add(code: Code, example: string, params?: PlcApcNotice<Code>['params']): void {
      let entry = found.get(code);
      if (entry === undefined) found.set(code, (entry = { count: 0, examples: [], params }));
      entry.count++;
      if (entry.examples.length < 10) entry.examples.push(example);
    },
    list(): PlcApcNotice<Code>[] {
      return codes.flatMap((code) => {
        const e = found.get(code);
        if (e === undefined) return [];
        return [
          {
            code,
            count: e.count,
            examples: e.examples,
            ...(e.params === undefined ? {} : { params: e.params }),
          },
        ];
      });
    },
  };
}
