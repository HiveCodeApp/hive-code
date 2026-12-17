import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, ChevronRight, CircleStop, GitFork } from 'lucide-react';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import { agentConversation, turnActivity, type ToolGroup } from './groupToolActivity';
import { AgentIcon, names } from './Accounts';
import { ModelTag } from './ModelTag';
import { modelName } from './modelName';
import { AgentName, AgentStack } from './AgentReplies';
import type { Computers } from '../../../packages/contracts/src/computers';
import { Elapsed } from './ThreadStatus';
import { ChatActivity } from './ChatActivity';
import { ChatMarkdown } from './ChatMarkdown';
import { ToolActivity } from './ToolActivity';
import './agents.css';

type Roster = { parent: Thread; current: string; workers: ToolGroup[]; reviewers: Thread[] };

export function AgentButton({
  computers,
  parent,
  current,
  workers,
  reviewers,
  open,
  navigate,
  replies,
}: Roster & {
  computers?: Computers;
  open: (id: string) => void;
  navigate: (id: string) => void;
  replies: () => void;
}) {
  const [expanded, expand] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const all = [...reviewers, ...workers];
  const canRead = reviewers.length > 0 || workers.some((a) => a.worker?.state !== 'history');
  const running = all.filter((a) => ('events' in a ? a.worker?.state === 'running' : a.active));
  const models = new Map<string, number>();
  for (const agent of all) {
    const model = agent.model ? modelName(agent.model) : names[agent.provider];
    models.set(model, (models.get(model) ?? 0) + 1);
  }
  const summary = Array.from(models, ([model, count]) => count + ' ' + model).join(', ');
  const choose = (a: Thread | ToolGroup) => {
    expand(false);
    button.current?.focus();
    if (a.id === current) return;
    if ('events' in a) open(a.id);
    else navigate(a.id);
  };
  useLayoutEffect(() => {
    if (!expanded) return;
    menu.current?.querySelector('.agent-children [aria-current]')?.scrollIntoView({ block: 'nearest' });
    const outside = (e: Event) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node))
        expand(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [expanded]);
  return (
    <div
      className="agent-switch"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          expand(false);
          button.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={button}
        className="agent-button"
        onClick={() => expand(!expanded)}
        data-tip={'Subagents · ' + summary + (running.length ? ' · ' + running.length + ' running' : '')}
        aria-label={'View subagents' + (running.length ? ', ' + running.length + ' running' : '')}
        aria-description={summary}
        aria-expanded={expanded}
      >
        <AgentStack agents={all} />
        <i className="agent-dot" hidden={!running.length} />
        <ChevronDown size={14} aria-hidden />
      </button>
      <div
        className="agent-list"
        role="group"
        aria-label="Subagent chats"
        ref={menu}
        hidden={!expanded}
        inert={!expanded}
      >
        <button
          type="button"
          className="agent-row agent-parent"
          aria-current={parent.id === current || undefined}
          onClick={() => choose(parent)}
        >
          <AgentIcon provider={parent.provider} />
          <strong data-tip={parent.title}>{parent.title}</strong>
          <span className="parent-label">Parent</span>
        </button>
        <hr />
        {canRead && (
          <button
            type="button"
            className="agent-row agent-all"
            onClick={() => {
              expand(false);
              replies();
            }}
          >
            <GitFork size={16} aria-hidden />
            All replies
            <small>
              {all.length} {all.length === 1 ? 'subagent' : 'subagents'}
            </small>
          </button>
        )}
        <div className="agent-children">
          {all.map((a) =>
            'events' in a ? (
              <AgentRow key={a.id} group={a} current={current} open={() => choose(a)} />
            ) : (
              <button
                key={a.id}
                className="agent-row"
                aria-current={a.id === current || undefined}
                onClick={() => choose(a)}
              >
                <AgentIcon provider={a.provider} />
                <AgentName name={a.focus || a.title} elsewhere={a.elsewhere} computers={computers} />
                <span className="agent-phase">
                  {a.status === 'idle' ? 'Finished' : a.status === 'failed' ? 'Incomplete' : a.status}
                  {a.active && <Elapsed start={a.active.startedAt} />}
                </span>
                <ArrowUpRight size={14} />
              </button>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

export function AgentRow({ group, open, current }: { group: ToolGroup; open: () => void; current?: string }) {
  const { name, start, end, state } = group.worker!;
  const label = (
    <strong data-tip={[name, group.model && modelName(group.model)].filter(Boolean).join(' · ')}>
      {name}
    </strong>
  );
  return (
    <button
      type="button"
      className="agent-row"
      onClick={open}
      aria-current={current === group.id || undefined}
    >
      <span className="agent-line">
        <AgentIcon provider={group.provider} />
        {label}
        {group.model && <ModelTag model={group.model} />}
        {group.calls > 0 && (
          <small className="agent-count">
            {group.calls} {group.calls === 1 ? 'call' : 'calls'}
          </small>
        )}
        {!!group.denied && <small className="tool-issue">{group.denied} denied</small>}
        <span className="agent-phase">
          {state === 'running' && (
            <>
              <i className="agent-dot" />
              Running
            </>
          )}
          {state === 'finished' && (
            <>
              <Check size={14} />
              Finished
            </>
          )}
          {state === 'failed' && 'Incomplete'}
          {state === 'stopped' && (
            <>
              <CircleStop size={14} />
              Stopped
            </>
          )}
          {state === 'ended' && 'Turn ended'}
          {(state === 'running' || end !== undefined) && <Elapsed start={start} end={end} />}
        </span>
        <ChevronRight size={14} aria-hidden />
      </span>
    </button>
  );
}

export function AgentChat({ group, thread, back }: { group: ToolGroup; thread?: string; back: () => void }) {
  const { name, state, start, end } = group.worker!;
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(state === 'running');
  const rows = agentConversation(group);
  const last = rows.at(-1);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [last?.id, last && 'text' in last ? last.text : undefined]);
  return (
    <section className="agent-chat" aria-label={'Chat with ' + name}>
      <div className="agent-heading">
        <button onClick={back} autoFocus>
          <ArrowLeft size={15} />
          Parent thread
        </button>
        <AgentIcon provider={group.provider} />
        <strong>{name}</strong>
        {group.model && <ModelTag model={group.model} />}
        <span className="agent-phase">
          {state === 'running' && <i className="agent-dot" />}
          {state === 'finished' && <Check size={14} />}
          {state === 'history' ? 'History' : state === 'ended' ? 'Turn ended' : state}
          {(end !== undefined || state === 'running') && <Elapsed start={start} end={end} />}
        </span>
      </div>
      <div
        className="agent-scroll"
        ref={scroll}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 80;
        }}
      >
        <div className="timeline">
          {state === 'history' && (
            <div className="event">
              This thread only recorded tool activity. Agent messages are unavailable.
            </div>
          )}
          {state !== 'history' && state !== 'running' && !rows.length && (
            <div className="event">The provider didn’t share messages for this subagent.</div>
          )}
          {rows.map((m) =>
            'events' in m ? (
              <ToolActivity key={m.id} group={m} />
            ) : m.role === 'system' ? (
              <div className="event" key={m.id}>
                {m.text}
              </div>
            ) : (
              <article className={m.role} key={m.id}>
                <div className="by">
                  <AgentIcon provider={group.provider} />
                  {m.role === 'user' ? 'Lead agent' : name}
                  <small>{new Date(m.at).toLocaleTimeString()}</small>
                </div>
                <ChatMarkdown thread={thread} text={m.text} streaming={false} />
              </article>
            ),
          )}
          <ChatActivity
            phase={state === 'running' ? turnActivity(group.events.at(-1)?.message) : undefined}
          />
        </div>
      </div>
    </section>
  );
}
