import { describe, expect, it } from 'vitest';
import { deliveryRequestValidators } from './deliveryValidators';

const validate = deliveryRequestValidators['help:open-manual'];

describe('help:open-manual', () => {
  it.each([null, 'klemmen', 'klemmen#bruecken'])('nimmt %j an', (topic) => {
    expect(validate({ topic })).toEqual({ ok: true, value: { topic } });
  });

  it.each([
    undefined,
    {},
    { topic: 1 },
    { topic: '' },
    { topic: '../x' },
    { topic: 'a#b#c' },
    { topic: 'https://x' },
    { topic: 'a', more: 1 },
  ])('lehnt %j ab', (payload) => {
    expect(validate(payload).ok).toBe(false);
  });
});
