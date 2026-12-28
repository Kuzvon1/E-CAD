/** Kanal aus delivery.ts (M12). Strikt wie alle Kanäle. */
import { ManualTopicPattern, type DeliveryIpcRequestValidators } from '@ecad/core/contracts';
import { fail, guard, strict } from './exchangeValidators';

const topicPattern = new RegExp(ManualTopicPattern);

export const deliveryRequestValidators: DeliveryIpcRequestValidators = {
  'help:open-manual': guard<{ readonly topic: string | null }>((payload) => {
    const topic = strict(payload, 'request', ['topic'])['topic'];
    if (topic === null) return { topic };
    return typeof topic === 'string' && topicPattern.test(topic)
      ? { topic }
      : fail('topic: invalid');
  }),
};
