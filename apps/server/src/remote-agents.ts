import { createHash, randomUUID } from 'node:crypto';
import type { Provider, Thread } from '../../../packages/contracts/src/index.ts';
import {
  reportLimit,
  type AgentProgress,
  type AgentVisit,
  type OutgoingAgent,
} from '../../../packages/contracts/src/remote-agents.ts';
import type { Engine } from '../../../packages/core/src/engine.ts';
import { redact } from '../../../packages/core/src/redact.ts';
import { accountMark } from './library-copies.ts';
import type { Library } from './library.ts';
import type { workspaceService } from './workspace-service.ts';

// Agents that a lead sends to another computer. On the lead's computer this lists what
// the desktop has to carry and takes the reports back. On the other computer it runs
// each agent as a chat of its own, in a worktree made from the lead's files.

type Project = {
  id: string;
  cwd: string;
  scratch: boolean;
  engine: Engine;
  workspaces: ReturnType<typeof workspaceService>;
};
type Account = {
  id: string;
  provider: Provider;
  email?: string;
  billing?: 'api';
  connected?: boolean;
  mismatch?: boolean;
};
type Options = {
  host: string;
  library: Library;
  open: () => Project[];
  openProject?: (id: string) => Promise<unknown>;
  accounts: () => Account[];
  available: Provider[];
  signal: AbortSignal;
};

const providerName = (provider: Provider) =>
  provider === 'claude' ? 'Claude' : provider === 'codex' ? 'Codex' : 'Demo';

/** The same chat ID for the same agent every time, so a repeated visit never starts a second one. */
function visitorId(secret: string, from: string, agent: string) {
  const hex = createHash('sha256').update(['agent', secret, from, agent].join('/')).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '4' + hex.slice(13, 16),
    '9' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}

export function remoteAgentService(options: Options) {
  const { library, host, signal } = options;
  /** The lead's files for each agent, taken once when it is first offered. */
  const checkpoints = new Map<string, Promise<string | undefined>>();
  /** Visits being set up, so two quick asks don't both do it. */
  const arriving = new Map<string, Promise<AgentProgress>>();

  const markOf = (accountId: string | undefined) => {
    const account = accountId && options.accounts().find((a) => a.id === accountId);
    return account && account.email
      ? accountMark({ provider: account.provider, email: account.email, billing: account.billing })
      : undefined;
  };

  async function outgoing(): Promise<OutgoingAgent[]> {
    const out: OutgoingAgent[] = [];
    for (const project of options.open()) {
      for (const { agent, lead, prompt, ask, stop } of project.engine.outgoing()) {
        const described = library.describe(project.id);
        if (!described || !agent.elsewhere) continue;
        let checkpoint: string | undefined;
        if (!stop && !agent.elsewhere.there) {
          if (!checkpoints.has(agent.id))
            checkpoints.set(
              agent.id,
              library.checkpoint(lead.id).catch(() => undefined),
            );
          checkpoint = await checkpoints.get(agent.id);
        }
        out.push({
          agent: agent.id,
          lead: lead.id,
          leadTitle: redact(lead.title),
          to: agent.elsewhere.host,
          project: {
            id: described.id,
            name: described.name,
            ...(described.repo && { repo: described.repo }),
          },
          ...(checkpoint && { checkpoint }),
          provider: agent.provider,
          ...(agent.model && { model: agent.model }),
          ...(markOf(agent.accountId) && { account: markOf(agent.accountId) }),
          focus: redact(agent.focus ?? agent.title),
          prompt,
          ask,
          stop,
          ...(agent.elsewhere.there && { there: agent.elsewhere.there }),
        });
      }
    }
    for (const id of checkpoints.keys()) if (!out.some((item) => item.agent === id)) checkpoints.delete(id);
    return out;
  }

  function update(agent: string, name: string, progress: AgentProgress) {
    for (const project of options.open())
      if (project.engine.list.some((t) => t.id === agent))
        return project.engine.agentUpdate(agent, name, progress);
    return false;
  }

  const projectWith = (thread: string) =>
    options.open().find((p) => p.engine.list.some((t) => t.id === thread));

  function progressOf(t: Thread): AgentProgress {
    if (t.status === 'idle') {
      const answer = t.messages.findLast((m) => m.role === 'assistant' && m.text.trim());
      return answer
        ? { state: 'finished', thread: t.id, report: redact(answer.text).slice(-reportLimit) }
        : { state: 'failed', thread: t.id, reason: 'The agent ended without a report.' };
    }
    if (t.status === 'failed' || t.status === 'interrupted')
      return {
        state: 'failed',
        thread: t.id,
        reason: 'The agent stopped with an error on the other computer.',
      };
    if (t.status === 'stopped')
      return { state: 'failed', thread: t.id, reason: 'The agent was stopped on the other computer.' };
    return { state: 'working', thread: t.id };
  }

  function status(from: string, agent: string): AgentProgress {
    const id = visitorId(library.secret, from, agent);
    const t = projectWith(id)?.engine.list.find((x) => x.id === id);
    return t ? progressOf(t) : { state: 'absent' };
  }

  async function arrive(visit: AgentVisit, id: string): Promise<AgentProgress> {
    const fail = (reason: string): AgentProgress => ({ state: 'failed', reason });
    if (visit.from === host) return fail('An agent can’t be sent to its own computer.');
    if (!options.available.includes(visit.provider))
      return fail(`Install ${providerName(visit.provider)} on this computer first.`);
    if (!options.open().some((p) => p.id === visit.project)) await options.openProject?.(visit.project);
    const project = options.open().find((p) => p.id === visit.project);
    if (!project) return fail('Open this project on the other computer first.');
    let accountId: string | undefined;
    if (visit.provider !== 'demo') {
      const usable = options
        .accounts()
        .filter((a) => a.provider === visit.provider && a.connected !== false && !a.mismatch);
      const same =
        visit.account &&
        usable.find(
          (a) =>
            a.email &&
            accountMark({ provider: a.provider, email: a.email, billing: a.billing }) === visit.account,
        );
      // A plan never turns into paid use here: an API account is only used when it is the same one.
      const account = same || usable.find((a) => a.billing !== 'api');
      if (!account) return fail(`Sign in to ${providerName(visit.provider)} on this computer first.`);
      accountId = account.id;
    }
    let isolated = false;
    const about: string[] = [];
    if (visit.checkpoint && !project.scratch) {
      const left = await library
        .bring(visit.lead, project, signal)
        .catch((): string[] | undefined => undefined);
      const path =
        left && (await project.workspaces.adopt(id, visit.checkpoint, signal).catch(() => undefined));
      if (!left || !path) return fail('The lead’s files couldn’t be set up on this computer.');
      isolated = true;
      if (left.length) about.push(`These files stayed with the lead: ${left.slice(0, 8).join(', ')}.`);
    } else about.push('The lead’s files didn’t come along, so this agent works in the project folder here.');
    if (projectWith(id)) return status(visit.from, visit.agent);
    const at = Date.now();
    const thread: Thread = {
      id,
      provider: visit.provider,
      created: at,
      updated: at,
      activityAt: at,
      title: `${visit.focus.slice(0, 50)} · from ${visit.fromName}`.slice(0, 76),
      focus: visit.focus,
      messages: [
        {
          id: randomUUID(),
          at,
          role: 'system',
          text: [
            `An agent for “${visit.leadTitle.slice(0, 120)}” on ${visit.fromName}. Its report goes back to that chat when this turn ends.`,
            ...about,
          ].join(' '),
        },
      ],
      children: [],
      queue: [
        { id: randomUUID(), prompt: visit.prompt, at, kind: 'chat', ...(visit.ask && { requireAsk: true }) },
      ],
      status: 'queued',
      ...(isolated && { isolated: true }),
      ...(accountId && { accountId }),
      ...(visit.model && { model: visit.model }),
    };
    project.engine.receive([thread], []);
    return { state: 'working', thread: id };
  }

  function visit(request: AgentVisit): Promise<AgentProgress> {
    const id = visitorId(library.secret, request.from, request.agent);
    const known = status(request.from, request.agent);
    if (known.state !== 'absent') return Promise.resolve(known);
    const pending = arriving.get(id) ?? arrive(request, id).finally(() => arriving.delete(id));
    arriving.set(id, pending);
    return pending;
  }

  function stop(from: string, agent: string) {
    const id = visitorId(library.secret, from, agent);
    const project = projectWith(id);
    const t = project?.engine.list.find((x) => x.id === id);
    if (project && t && !['idle', 'failed', 'stopped', 'interrupted'].includes(t.status))
      project.engine.command(randomUUID(), { kind: 'stop', id });
    return true;
  }

  return { outgoing, update, status, visit, stop };
}
export type RemoteAgents = ReturnType<typeof remoteAgentService>;
