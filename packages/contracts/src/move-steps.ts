import { z } from 'zod';
import { hostProjectId } from './host-projects.ts';
import { hostId } from './library.ts';
import { moveHandoff } from './moves.ts';

// POST /api/move, between the desktop and one host. The desktop asks the two hosts
// in turn, and each step can be repeated after a lost connection. `docs/computers.md`
// describes the whole move.

const thread = z.uuid().lowercase();
const epoch = z.int().nonnegative();
/** Names one hold. */
const lease = z.uuid();
const name = z.string().trim().min(1).max(255);

export const moveStep = z.discriminatedUnion('kind', [
  // Stops the chat at a safe point, records its files and keeps it still for a few
  // minutes. Answers with `HeldChat`.
  z.strictObject({ kind: z.literal('hold'), thread }),
  // Keeps it still for longer. Refused once that hold has ended, also when there is a new one,
  // because the chat may have gone on in between.
  z.strictObject({ kind: z.literal('renew'), thread, lease }),
  // The move ended early. The chat goes on where it was.
  z.strictObject({ kind: z.literal('let-go'), thread, lease }),
  // From here only `to` may run it. Refused unless that hold still lasts.
  z.strictObject({ kind: z.literal('release'), thread, to: hostId, epoch, lease }),
  // The new computer checks the copy, its files and the accounts, and gets everything
  // ready. It can't run the chat yet.
  z.strictObject({
    kind: z.literal('prepare'),
    thread,
    /** Unique to this attempt, even when the copy is identical. */
    transfer: z.uuid(),
    /** The exact offline copy the owner confirmed. */
    confirmedHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    from: hostId,
    /** What `hold` answered. Absent when the owner continues from the last copy. */
    held: z
      .strictObject({
        epoch,
        checkpoint: z.string().max(64).optional(),
        /** The copy that was carried. An older one can still arrive after it. */
        hash: z.string().length(64),
      })
      .optional(),
    project: hostProjectId,
    /** The owner's names for both computers, for the line in the chat. */
    fromName: name,
    toName: name,
    /** Names of the keys saved for the project on the old computer. Never values. */
    keys: z.array(z.string().max(255)).max(1000).optional(),
    /** Brief the agent there. See `moveHandoff`. */
    handoff: moveHandoff.optional(),
  }),
  // The new computer owns the chat and goes on with it. Answers false when what
  // `prepare` made is gone, so it took nothing.
  // Old saved moves carry no transfer ID. Only an old preparation can match one.
  z.strictObject({
    kind: z.literal('take'),
    thread,
    epoch,
    transfer: z.uuid().optional(),
    project: hostProjectId.optional(),
  }),
  // `take` answered false, so the old computer has its chat back.
  z.strictObject({ kind: z.literal('return'), thread, epoch, to: hostId.optional() }),
  // The move ended before `release`, so what `prepare` made can go.
  z.strictObject({ kind: z.literal('drop'), thread, transfer: z.uuid().optional() }),
]);
export type MoveStepRequest = z.infer<typeof moveStep>;

export const heldChat = z.object({
  host: hostId,
  lease,
  epoch,
  title: z.string(),
  checkpoint: z.string().optional(),
  project: z.object({ id: hostProjectId, name: z.string(), repo: z.string().optional() }),
  keys: z.array(z.string()),
});
export type HeldChat = z.infer<typeof heldChat>;
export const preparedChat = z.object({ epoch });
