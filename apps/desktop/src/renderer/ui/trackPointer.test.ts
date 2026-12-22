import { describe, expect, it, vi } from 'vitest';
import { trackPointer } from './trackPointer';

describe('Mausgeste (Review M8 N13)', () => {
  const start = () => {
    const target = new EventTarget();
    const gesture = { move: vi.fn(), up: vi.fn(), cancel: vi.fn() };
    trackPointer(gesture, target);
    const fire = (type: string): void => {
      target.dispatchEvent(new Event(type));
    };
    return { gesture, fire };
  };

  it.each(['pointercancel', 'blur'])('%s bricht ab, spätere Ereignisse wirken nicht', (type) => {
    const { gesture, fire } = start();
    fire(type);
    fire('pointermove');
    fire('pointerup');
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
    expect(gesture.move).not.toHaveBeenCalled();
    expect(gesture.up).not.toHaveBeenCalled();
  });

  it('Loslassen beendet die Geste', () => {
    const { gesture, fire } = start();
    fire('pointermove');
    fire('pointerup');
    fire('blur');
    expect(gesture.move).toHaveBeenCalledTimes(1);
    expect(gesture.up).toHaveBeenCalledTimes(1);
    expect(gesture.cancel).not.toHaveBeenCalled();
  });
});
