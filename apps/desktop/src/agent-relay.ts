import { setTimeout as delay } from 'node:timers/promises';
import { carryChat, CarryRefused } from '../../server/src/library-carry.ts';
import type { LibrarySide } from '../../server/src/library-side.ts';
import { thisComputer, type Computer } from '../../../packages/contracts/src/computers.ts';
import {
  agentProgress,
  outgoingAgents,
  type AgentProgress,
  type OutgoingAgent,
} from '../../../packages/contracts/src/remote-agents.ts';
import { MoveProblem } from './moves.ts';

// Carries agents that a lead sends to another computer, and their reports back. Only
// the desktop reaches every computer, so this runs while the app is open. Nothing is
// saved here: each computer keeps its own part, and every step can be repeated.

type Reply = { status: number; body: unknown } | undefined;
export type RelayOptions = {
  computers: () => Computer[];
  side: (computer: string) => LibrarySide | undefined;
  ask: (
    computer: string,
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    signal: AbortSignal,
  ) => Promise<Reply>;
  /** The same project on that computer, opened there. Rejects with `MoveProblem`. */
  project: (computer: string, project: OutgoingAgent['project'], signal: AbortSignal) => Promise<string>;
  intervalMs?: number;
};

class Away extends Error {}

export function relayAgents(options: RelayOptions) {
  const { computers, intervalMs = 3000 } = options;
  const stop = new AbortController();
  const busy = new Set<string>();
  let wake: (() => void) | undefined;

  async function call(computer: string, method: 'GET' | 'POST', path: string, body?: unknown, ms = 60000) {
    const reply = await options
      .ask(computer, method, path, body, AbortSignal.any([stop.signal, AbortSignal.timeout(ms)]))
      .catch(() => undefined);
    if (!reply || reply.status !== 200) throw new Away();
    return reply.body;
  }
  const connected = () => computers().filter((c) => c.phase === 'connected' && c.host);

  async function carry(origin: Computer, item: OutgoingAgent) {
    const to = connected().find((c) => c.host === item.to);
    // It goes as soon as that computer is connected. The lead waits for it until then.
    if (!to) return;
    const update = (progress: AgentProgress) =>
      call(origin.id, 'POST', '/api/agents/update', { agent: item.agent, name: to.name, progress });
    if (item.stop) {
      await call(to.id, 'POST', '/api/agents/visit-stop', { from: origin.host, agent: item.agent });
      return update({ state: 'failed', reason: 'Stopped.' });
    }
    let progress = agentProgress.parse(
      await call(to.id, 'GET', `/api/agents/visit/${origin.host}/${item.agent}`),
    );
    if (progress.state === 'absent') {
      try {
        const project = await options.project(to.id, item.project, stop.signal);
        if (item.checkpoint) {
          const [from, there] = [options.side(origin.id), options.side(to.id)];
          if (!from || !there) throw new Away();
          await carryChat({
            from,
            to: there,
            host: origin.host!,
            thread: item.lead,
            checkpoint: item.checkpoint,
            signal: stop.signal,
          });
        }
        progress = agentProgress.parse(
          await call(
            to.id,
            'POST',
            '/api/agents/visit',
            {
              from: origin.host,
              fromName: origin.name,
              agent: item.agent,
              lead: item.lead,
              leadTitle: item.leadTitle,
              project,
              ...(item.checkpoint && { checkpoint: item.checkpoint }),
              provider: item.provider,
              ...(item.model && { model: item.model }),
              ...(item.account && { account: item.account }),
              focus: item.focus,
              prompt: item.prompt,
              // A server never gets to act on this PC without the owner's approval.
              ask: item.ask || to.id === thisComputer,
            },
            15 * 60000,
          ),
        );
      } catch (error) {
        if (!(error instanceof MoveProblem || error instanceof CarryRefused)) throw error;
        progress = { state: 'failed', reason: error.message };
      }
    }
    if (progress.state !== 'absent') await update(progress);
  }

  async function round() {
    for (const origin of connected()) {
      const listed = outgoingAgents.safeParse(
        await call(origin.id, 'GET', '/api/agents/out').catch(() => undefined),
      );
      if (!listed.success || listed.data.host !== origin.host) continue;
      for (const item of listed.data.agents) {
        if (busy.has(item.agent)) continue;
        busy.add(item.agent);
        void carry(origin, item)
          .catch(() => {})
          .finally(() => busy.delete(item.agent));
      }
    }
  }

  const done = (async () => {
    while (!stop.signal.aborted) {
      await round().catch(() => {});
      await new Promise<void>((resolve) => {
        wake = resolve;
        void delay(intervalMs, undefined, { signal: stop.signal }).then(resolve, resolve);
      });
    }
  })();
  return {
    /** Looks again now, such as when a computer connects. */
    poke: () => wake?.(),
    async close() {
      stop.abort();
      await done;
    },
  };
}
