import { useId, useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import { AgentIcon, names } from './Accounts';
import { modelName } from './modelName';
import { MarkdownBody } from './ChatMarkdown';
import { Elapsed } from './ThreadStatus';
import type { ToolGroup } from './groupToolActivity';
import { providerCounts } from './threadAgents';
import type { Computers } from '../../../packages/contracts/src/computers';
import { ownerOf } from './computerProjects';
import { computerName } from './Computers';
import { RuntimeText } from './RuntimeCheck';
import './agentReplies.css';

type Agent = Thread | ToolGroup;

export function AgentName({
  name,
  elsewhere,
  computers,
}: {
  name: string;
  elsewhere?: Thread['elsewhere'];
  computers?: Computers;
}) {
  const computer = elsewhere && ownerOf(computers, elsewhere.host);
  const location = elsewhere ? 'on ' + (computer ? computerName(computer) : 'another computer') : '';
  return (
    <span className="agent-name">
      <strong>{name}</strong>
      <small className="team-collapse" hidden={!elsewhere} data-tip={location}>
        <RuntimeText text={location} />
      </small>
    </span>
  );
}

export function AgentStack({ agents }: { agents: Agent[] }) {
  return (
    <span className="agent-stack" aria-hidden="true">
      {providerCounts(agents).map(({ provider, count }) => (
        <span className="agent-total" key={provider}>
          <AgentIcon provider={provider} />
          <b key={count}>{count}</b>
        </span>
      ))}
    </span>
  );
}

// The parent shows each agent's latest answer. Its full transcript, including
// earlier attempts, instructions and tool receipts, stays in the child chat.
function report(agent: Agent) {
  if ('events' in agent) {
    const { name, start, state } = agent.worker!;
    const reply = agent.events.findLast(({ message }) => message.agent?.role === 'assistant')?.message;
    const task = agent.events.find(({ message }) => message.agent?.role === 'user')?.message.text.trim();
    return { name, task, state, start, text: reply?.text, at: reply?.at };
  }
  const reply = agent.messages.findLast((message) => message.role === 'assistant');
  return {
    name: agent.focus || agent.title,
    state: agent.status === 'idle' ? 'finished' : agent.status,
    start: agent.active?.startedAt,
    text: agent.reviewResult || reply?.text,
    at: reply?.at ?? agent.updated,
    task: undefined,
  };
}

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

export function AgentReplies<T extends Agent>({
  computers,
  agents,
  thread,
  label,
  reveal,
  open,
  controls,
  children,
}: {
  computers?: Computers;
  agents: T[];
  thread?: string;
  label?: string;
  reveal: number;
  open: (id: string) => void;
  controls?: (agent: T, index: number) => ReactNode;
  children?: ReactNode;
}) {
  const panel = useId();
  // A new "All replies" request opens every group, including ones that
  // the user collapsed before inspecting an individual agent.
  const [collapsedAt, collapse] = useState<number>();
  const expanded = collapsedAt !== reveal;
  const reports = agents.map(report);
  const replied = reports.filter((r) => r.state !== 'running' && r.text?.trim()).length;
  const running = reports.filter((r) => r.state === 'running').length;
  const counts = providerCounts(agents).map(({ provider, count }) => count + ' ' + names[provider]);
  return (
    <div className="agent-replies">
      <button
        type="button"
        className="agent-disclosure"
        aria-expanded={expanded}
        aria-controls={panel}
        aria-description={counts.join(', ')}
        onClick={() => collapse(expanded ? reveal : undefined)}
      >
        <AgentStack agents={agents} />
        {label ?? (agents.length === 1 ? 'Subagent' : 'Subagents')}
        <span className="agent-progress">
          <Check size={14} aria-hidden data-visible={!!replied && replied === agents.length && !running} />
          {replied || !running ? replied + ' replied' : ''}
          {running > 0 && (replied ? ' · ' : '') + running + ' running'}
        </span>
        <ChevronDown size={15} aria-hidden />
      </button>
      <div className="agent-feed" id={panel} inert={!expanded} aria-hidden={!expanded}>
        <div>
          {agents.map((agent, index) => {
            const { name, text, task, state, start, at } = reports[index];
            const live = state === 'running';
            const custom = controls?.(agent, index);
            return (
              <div className="agent-response" key={agent.id}>
                {custom ?? (
                  <button
                    type="button"
                    className="agent-author"
                    onClick={() => open(agent.id)}
                    aria-label={
                      'events' in agent
                        ? 'Open chat with ' + name
                        : (agent.swarmWorker || agent.pairedRound ? 'Open agent ' : 'Open reviewer ') +
                          (index + 1) +
                          ' · ' +
                          name
                    }
                    data-tip={[name, agent.model && modelName(agent.model)].filter(Boolean).join(' · ')}
                  >
                    <AgentIcon provider={agent.provider} />
                    <AgentName
                      name={name}
                      elsewhere={'events' in agent ? undefined : agent.elsewhere}
                      computers={computers}
                    />
                    <small>{names[agent.provider]}</small>
                    <span className="agent-phase">
                      {live && (
                        <>
                          <i className="agent-dot" />
                          Running
                        </>
                      )}
                      {!live &&
                        state !== 'finished' &&
                        (state === 'failed' ? 'Incomplete' : state === 'ended' ? 'Turn ended' : state)}
                      {live && start !== undefined ? (
                        <Elapsed start={start} />
                      ) : (
                        at !== undefined && (
                          <time dateTime={new Date(at).toISOString()}>{clock.format(at)}</time>
                        )
                      )}
                    </span>
                  </button>
                )}
                {task && (live || !text) && <div className="agent-task">{task.slice(0, 240)}</div>}
                {text ? (
                  <div className="agent-answer">
                    <MarkdownBody
                      thread={'events' in agent ? thread : agent.id}
                      text={text}
                      streaming={live}
                    />
                  </div>
                ) : (
                  state === 'finished' && <small className="agent-answer">No reply shared</small>
                )}
              </div>
            );
          })}
          {children}
        </div>
      </div>
    </div>
  );
}
