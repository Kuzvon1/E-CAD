import type { FunctionKind } from '../contracts/device';
import { FunctionDefinitions } from '../rules/functionDefinitions';

/** `true`, wenn Symbole dieser Funktion einem Betriebsmittel zugeordnet sein müssen. */
export function functionRequiresDevice(kind: FunctionKind): boolean {
  return FunctionDefinitions[kind].requiresDevice;
}
