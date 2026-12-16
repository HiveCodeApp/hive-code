import { z } from 'zod';
import { bundledGame, pairsSchema } from './manifest.ts';
import { bundledExtensions } from './bundled.ts';
import { gameEvent, type Flight, type GameSlot } from './api.ts';

// The revision identifies a presentation change within this Arcade session.
// Only the owner knows which thread the current button opens.
const notice = z.strictObject({
  kind: z.enum(['reply', 'finished']),
  revision: z.number().int().positive(),
});
export type ArcadeNotice = z.infer<typeof notice>;

export type ArcadeFrame = {
  api: 1;
  games: GameSlot[];
  flight: Flight;
  hold: 'offline' | 'none';
  notice: ArcadeNotice | null;
};

// Only owner UI metadata for enabled games and the limited, read-only event
// can cross the desktop partition. No raw snapshot, workflow IDs or prompts.
const game = z.union([pairsSchema, bundledGame]);
const frameSchema = z.strictObject({
  api: z.literal(1),
  games: z
    .array(
      z.strictObject({
        id: z
          .string()
          .max(64)
          .regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/),
        version: z
          .string()
          .max(20)
          .regex(/^\d+\.\d+\.\d+$/),
        name: z
          .string()
          .min(1)
          .max(48)
          .regex(/^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+$/u),
        bundled: z.boolean(),
        activity: z.boolean(),
        game,
      }),
    )
    .max(88),
  flight: z.strictObject({
    count: z.number().int().min(0).max(1024),
    economical: z.boolean(),
    mode: z.enum(['Planning', 'Summarizing', 'Reviewing', 'Working', 'Free play']),
    pilot: z.enum(['mint', 'coral', 'gold']),
  }),
  hold: z.enum(['offline', 'none']),
  notice: notice.nullable(),
});

export function parseArcadeFrame(value: unknown): ArcadeFrame | null {
  const parsed = frameSchema.safeParse(value);
  if (!parsed.success) return null;
  const ids = new Set<string>();
  for (const slot of parsed.data.games) {
    if (ids.has(slot.id) || slot.bundled !== slot.id.startsWith('hive.')) return null;
    ids.add(slot.id);
    if (!slot.bundled) {
      if (slot.game.template !== 'pairs') return null;
      continue;
    }
    const known = bundledExtensions.find((entry) => entry.id === slot.id);
    if (
      known?.kind !== 'game' ||
      known.name !== slot.name ||
      known.version !== slot.version ||
      JSON.stringify(game.parse(known.game)) !== JSON.stringify(slot.game)
    )
      return null;
  }
  if (!parsed.data.games.some((slot) => slot.activity))
    parsed.data.flight = gameEvent(false, parsed.data.flight, false).flight;
  if (parsed.data.hold === 'offline') parsed.data.notice = null;
  return parsed.data;
}
