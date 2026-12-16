import { z } from 'zod';

// What the host last found installed for each card, in the order of
// `capabilities.gpus`. A null entry is a card that was not checked.
const runtimeCardSchema = z
  .strictObject({
    backend: z.enum(['cuda', 'rocm', 'metal']),
    driver: z.boolean().optional(),
    torch: z.boolean().optional(),
  })
  .refine(
    (card) =>
      (typeof card.driver === 'boolean' || typeof card.torch === 'boolean') &&
      (card.backend !== 'metal' || !('driver' in card)),
  );

export const runtimeSchema = z.strictObject({
  checkedAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  cards: z
    .array(runtimeCardSchema.nullable())
    .min(1)
    .max(16)
    .refine((cards) => cards.some((card) => card !== null)),
});

export const projectEvidenceSchema = runtimeSchema.refine((evidence) =>
  evidence.cards.every((card) => !card || (!('driver' in card) && typeof card.torch === 'boolean')),
);
