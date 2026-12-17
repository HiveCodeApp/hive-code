import { z } from 'zod';
import { hostProjectId } from './host-projects.ts';
import { hostId } from './library.ts';

// An agent that a lead on one computer sends to another. The desktop is the only
// one that reaches both, so it carries the work there and the report back. Every
// step can be asked again: the computer that runs the agent names its chat after
// the agent, so a lost answer never starts a second one. `docs/computers.md`
// describes the rules.

const thread = z.uuid().lowercase();
const name = z.string().trim().min(1).max(255);
const provider = z.enum(['demo', 'codex', 'claude']);
/** The longest report that goes back to the lead. */
export const reportLimit = 14000;

/** GET /api/agents/out on the lead's computer. */
export const outgoingAgent = z.strictObject({
  /** The agent's chat on the lead's computer. */
  agent: thread,
  lead: thread,
  leadTitle: z.string().max(1000),
  /** The computer that runs it. */
  to: hostId,
  project: z.strictObject({
    id: hostProjectId,
    name: z.string().max(1000),
    repo: z.string().max(1000).optional(),
  }),
  /** The lead's files when it handed the work out. */
  checkpoint: z.string().max(64).optional(),
  provider,
  model: z.string().max(200).optional(),
  /** The account the lead chose for it, by its mark. That computer uses the same one if it has it. */
  account: z.string().max(64).optional(),
  focus: z.string().max(1000),
  prompt: z.string().max(200_000),
  /** Approvals are asked there for every action. */
  ask: z.boolean(),
  /** The lead stopped it. The other computer stops its chat. */
  stop: z.boolean(),
  /** Its chat on the other computer, once that computer has it. */
  there: thread.optional(),
});
export type OutgoingAgent = z.infer<typeof outgoingAgent>;
export const outgoingAgents = z.strictObject({ host: hostId, agents: z.array(outgoingAgent).max(200) });

/** POST /api/agents/visit on the computer that runs it. Repeating it is harmless. */
export const agentVisit = z.strictObject({
  from: hostId,
  fromName: name,
  agent: thread,
  lead: thread,
  leadTitle: z.string().max(1000),
  /** This computer's own project, found by the desktop. */
  project: hostProjectId,
  checkpoint: z.string().max(64).optional(),
  provider,
  model: z.string().max(200).optional(),
  account: z.string().max(64).optional(),
  focus: z.string().max(1000),
  prompt: z.string().max(200_000),
  ask: z.boolean(),
});
export type AgentVisit = z.infer<typeof agentVisit>;

/** POST /api/agents/visit-stop. The chat there stops. Repeating it is harmless. */
export const agentVisitStop = z.strictObject({ from: hostId, agent: thread });

/** How the agent's chat is doing on the computer that runs it. */
export const agentProgress = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('absent') }),
  z.strictObject({ state: z.literal('working'), thread }),
  z.strictObject({ state: z.literal('finished'), thread, report: z.string().max(reportLimit) }),
  z.strictObject({ state: z.literal('failed'), thread: thread.optional(), reason: z.string().max(1000) }),
]);
export type AgentProgress = z.infer<typeof agentProgress>;

/** POST /api/agents/update on the lead's computer. */
export const agentUpdate = z.strictObject({
  agent: thread,
  /** Where it runs, for the lines in the chat. */
  name,
  progress: agentProgress,
});
export type AgentUpdate = z.infer<typeof agentUpdate>;
