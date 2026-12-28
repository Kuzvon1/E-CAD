/** Zielindex einer Pfeil-, Pos1- oder Ende-Taste in einer Reihe mit Umlauf; sonst `null`. */
export function nextIndex(
  key: string,
  index: number,
  length: number,
  orientation: 'horizontal' | 'vertical',
): number | null {
  if (length === 0) return null;
  const forward = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
  const back = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
  if (key === forward) return (index + 1) % length;
  if (key === back) return (index <= 0 ? length : index) - 1;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  return null;
}
