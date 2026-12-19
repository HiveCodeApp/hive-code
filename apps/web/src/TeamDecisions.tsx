import { accountLabel } from './accountLabel';
import { useState, ViewTransition } from 'react';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import type { Account, Command, Thread } from '../../../packages/contracts/src/index.ts';
import { AgentIcon, names } from './Accounts';

type Controls = {
  pending: boolean;
  send: (command: Command) => Promise<unknown>;
};

export function DecisionBody({ thread, pending, send }: Controls & { thread: Thread }) {
  const approval = thread.approval;
  if (!approval) return null;
  return (
    <>
      <pre>{approval.text}</pre>
      {approval.canAllowCommands ? (
        <p>
          Allowing shell commands covers all commands from this agent until this turn ends. They may run
          outside the sandbox with your account permissions.
        </p>
      ) : (
        thread.provider === 'claude' && (
          <p>
            Only approve trusted operations. Shell commands may run with the host account’s full permissions.
          </p>
        )
      )}
      {[false, true].map((accept) => (
        <button
          type="button"
          key={String(accept)}
          disabled={pending}
          className={accept ? 'gold' : ''}
          onClick={() => void send({ kind: 'decide', id: thread.id, approval: approval.id, accept })}
        >
          {accept ? 'Approve once' : 'Deny'}
        </button>
      ))}
      {approval.canAllowCommands && (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            void send({
              kind: 'decide',
              id: thread.id,
              approval: approval.id,
              accept: true,
              allowCommands: true,
            })
          }
        >
          Allow shell commands this turn
        </button>
      )}
    </>
  );
}

export function TeamDecisions({
  lead,
  workers,
  accounts,
  ...controls
}: Controls & { lead: Thread; workers: Thread[]; accounts: Account[] }) {
  const [selected, select] = useState<string>();
  const batch = lead.reviewBatch;
  if (!batch || lead.status !== 'waiting' || !lead.workingSwarm || lead.retired) return null;
  const rows = batch.flatMap((workerId, index) => {
    const child = workers.find((t) => t.id === workerId);
    if (
      !child?.approval ||
      child.parent !== lead.id ||
      !child.swarmWorker ||
      child.retired ||
      child.status !== 'approval'
    )
      return [];
    const account = accounts.find((a) => a.id === child.accountId && a.provider === child.provider);
    const agent = 'Agent ' + (index + 1);
    // A new question must always start collapsed. Never put a second approval
    // under the pointer after a decision or a concurrent answer in another tab.
    const id = child.approval.id;
    const open = id === selected;
    return [
      <div className="team-question" key={id}>
        <button
          type="button"
          className="decision-toggle"
          aria-expanded={open}
          onClick={() => select(open ? undefined : id)}
        >
          <AgentIcon provider={child.provider} />
          <span>{agent}</span>
          <span>{child.focus || child.title}</span>
          <ChevronRight size={14} />
        </button>
        <div className="team-collapse decision-body" hidden={!open} inert={!open}>
          <p>
            {[names[child.provider], account && accountLabel(account), child.reportedModel ?? child.model]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <DecisionBody thread={child} {...controls} />
        </div>
      </div>,
    ];
  });
  return (
    <ViewTransition default="thread-move">
      {rows.length > 0 && (
        <section className="approval team-decisions" aria-label="Team decisions">
          <strong>
            <ShieldCheck size={15} />
            {rows.length === 1 ? '1 decision needed' : rows.length + ' decisions needed'}
          </strong>
          {rows}
        </section>
      )}
    </ViewTransition>
  );
}
