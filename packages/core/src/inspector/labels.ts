import type { DocumentState } from '../contracts/commands';
import type { DesignationStyle, EntityId } from '../contracts/document';
import { formatDesignation } from '../rules/designation';
import { structureChain } from '../titleblock/pageOrder';

/** Kennzeichentext der Strukturkette eines Knotens, z. B. `=A1=M2` oder `+S1`. */
export function designationKeyFromNodes(
  state: DocumentState,
  nodeId: EntityId,
  style: DesignationStyle,
): string {
  const chain = structureChain(state, nodeId);
  return formatDesignation(
    chain.map((n) => ({ aspect: n.aspect, code: n.code })),
    style,
  );
}
