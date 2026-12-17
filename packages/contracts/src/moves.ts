import { z } from 'zod';
import { computerId } from './computers.ts';

/**
 * What the new computer tells the agent when the chat arrives. Its provider session
 * stays behind, so without this the first turn there starts cold.
 */
export const moveHandoff = z.strictObject({
  /** The owner's own words for the next computer. */
  note: z.string().trim().max(4000).optional(),
  /** Start a turn there at once, also when nothing was queued. */
  start: z.boolean(),
});
export type MoveHandoff = z.infer<typeof moveHandoff>;

// A chat on its way to another computer. The desktop carries it, so a page only
// asks for the move and shows what `Computers.moves` says.

export const moveRequest = z.strictObject({
  kind: z.literal('move'),
  /** The lead of the chat. Its agents go with it. */
  thread: z.uuid(),
  /** Where it is now and where it continues. One of them is usually the page's own computer. */
  from: computerId,
  to: computerId,
  /**
   * Continue from the last copy because `from` can't be reached. The owner must
   * confirm this: work done there after that copy isn't in it. It isn't lost either.
   * `from` keeps it as a separate chat when it comes back.
   */
  fromCopy: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  /** Brief the agent on the new computer. Without it the chat arrives as it was. */
  handoff: moveHandoff.optional(),
});
/** Removes a failed move from the list. The chat stays where it is. */
export const forgetMoveRequest = z.strictObject({ kind: z.literal('forget-move'), thread: z.uuid() });

export type MoveStep =
  // Its agents stop at a safe point. Nothing is lost if the move ends here.
  | 'stopping'
  // The conversation and files are on their way.
  | 'copying'
  // The other computer takes over. From here the move can only go forward.
  | 'starting'
  // A computer went away after that point. The move continues when it is back. `detail` says which.
  | 'waiting'
  // The chat stays where it was and works as before. `detail` says why.
  | 'failed';

/** A finished move leaves the list. The chat itself then says where it came from. */
export type ChatMove = {
  thread: string;
  title: string;
  from: string;
  to: string;
  step: MoveStep;
  /** One plain sentence, always present for `waiting` and `failed`. */
  detail?: string;
};
export type MoveRequest = z.infer<typeof moveRequest> | z.infer<typeof forgetMoveRequest>;
