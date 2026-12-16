import { z } from 'zod';

// Version 1 is data-only. The only executable implementations ship with the host.
// Keep this schema portable so the CLI, browser and service agree on what can run.
export const extensionApi = 1 as const;
export const extensionBytes = 16 * 1024;
export type Capability = 'activity' | 'hardware';
const label = (length: number) =>
  z
    .string()
    .min(1)
    .max(length)
    .regex(/^(?!\s)(?!.*\s$)[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+$/u);
const idPattern = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
const proof = z.strictObject({
  publisher: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
});
const common = {
  api: z.literal(extensionApi),
  id: z.string().max(64).regex(idPattern),
  name: label(48),
  author: label(64),
  version: z.string().regex(/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/),
  summary: label(200),
  proof: proof.optional(),
};
export const pairsSchema = z.strictObject({
  template: z.literal('pairs'),
  pairs: z.number().int().min(3).max(8),
  seed: z.number().int().min(1).max(2147483647),
  palette: z.enum(['amber', 'mint', 'violet']),
});
export const parallelSchema = z.strictObject({
  template: z.literal('parallel'),
  cores: z.number().int().min(1).max(64),
  memoryMiB: z.number().int().min(64).max(524288),
  diskMiB: z.number().int().min(0).max(1048576),
  limit: z.number().int().min(1).max(32),
});
export const bundledGame = z.strictObject({
  template: z.literal('bundled'),
  game: z.enum([
    'roll',
    'signal',
    'lock',
    'survival',
    'midway',
    'aim',
    'vault',
    'floe',
    'rhythm',
    'league',
    'tokenwild',
    'stratos',
  ]),
});
const game = z.strictObject({
  ...common,
  kind: z.literal('game'),
  permissions: z.array(z.literal('activity')).max(1),
  game: z.union([pairsSchema, bundledGame]),
});
const workload = z.strictObject({
  ...common,
  kind: z.literal('workload'),
  permissions: z.tuple([z.literal('hardware')]),
  workload: parallelSchema,
});
export const manifestSchema = z.discriminatedUnion('kind', [game, workload]);
export type Manifest = z.infer<typeof manifestSchema>;

// The public package format excludes host identifiers and native implementations.
const externalId = z
  .string()
  .max(64)
  .regex(/^(?!hive\.)[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/);
export const customManifestSchema = z.discriminatedUnion('kind', [
  game.extend({ id: externalId, game: pairsSchema }),
  workload.extend({ id: externalId }),
]);

export function parseManifest(value: unknown): Manifest {
  const result = manifestSchema.safeParse(value);
  if (
    !result.success ||
    (!result.data.id.startsWith('hive.') &&
      result.data.kind === 'game' &&
      result.data.game.template === 'bundled')
  ) {
    throw new Error('Incompatible extension manifest.');
  }
  return result.data;
}
