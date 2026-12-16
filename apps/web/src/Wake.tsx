import { apiPath } from './api';
import { useState } from 'react';
import { Power } from 'lucide-react';
import type { PoolMachine, Snapshot } from '../../../packages/contracts/src/index.ts';
import { RuntimeText } from './RuntimeCheck';
import './wake.css';

type Props = { machine: PoolMachine; online: boolean };
async function request(id: string, action: { kind: 'wake' | 'forget' } | { kind: 'set'; mac: string }) {
  const res = await fetch(apiPath('/api/peer-wake'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, ...action }),
  });
  const result: unknown = await res.json();
  if (!res.ok || result !== true) throw Error(typeof result === 'string' ? result : 'Try again.');
}

function useAction() {
  const [message, show] = useState('');
  const [pending, wait] = useState(false);
  async function run(action: () => Promise<void>) {
    wait(true);
    show('');
    try {
      await action();
    } catch (error) {
      show(
        error instanceof TypeError || !(error instanceof Error)
          ? 'Couldn’t reach this computer.'
          : error.message,
      );
    } finally {
      wait(false);
    }
  }
  return { message, show, pending, run };
}

function Feedback({ text }: { text: string }) {
  return (
    <div className="team-collapse" hidden={!text}>
      <small role="status">
        <RuntimeText text={text} />
      </small>
    </div>
  );
}

export function WakeButton({ machine, online }: Props) {
  const { pending, run, message, show } = useAction();
  const [requested, setRequested] = useState<number>();
  const fresh =
    !!machine.activity && !!machine.lastReportAt && Math.abs(Date.now() - machine.lastReportAt) <= 30_000;
  return (
    <div className="wake-action">
      <button
        type="button"
        aria-label={'Wake ' + machine.name}
        disabled={!online || pending || fresh}
        onClick={() =>
          void run(async () => {
            const at = Date.now();
            await request(machine.id, { kind: 'wake' });
            setRequested(at);
            show('Wake packet sent. Check for a fresh report.');
          })
        }
      >
        <Power size={14} aria-hidden="true" />
        <RuntimeText text={fresh ? 'Active' : pending ? 'Sending…' : 'Wake'} />
      </button>
      <Feedback
        text={
          fresh && requested && (machine.lastReportAt ?? 0) > requested ? 'New report received.' : message
        }
      />
    </div>
  );
}

function WakeMachine({ machine, online, configured }: Props & { configured: boolean }) {
  const [expanded, expand] = useState(false);
  const [mac, input] = useState('');
  const { pending, run, message, show } = useAction();
  function toggle() {
    input('');
    show('');
    expand(!expanded);
  }
  return (
    <div className="wake-machine">
      <div className="wake-line">
        <strong>{machine.name}</strong>
        <div className="team-collapse" hidden={!configured} inert={!configured}>
          <WakeButton machine={machine} online={online} />
        </div>
        <button
          type="button"
          disabled={pending || !online}
          aria-expanded={expanded}
          aria-label={
            (expanded ? 'Cancel setup for ' : configured ? 'Edit wake settings for ' : 'Set up wake for ') +
            machine.name
          }
          onClick={toggle}
        >
          <RuntimeText text={expanded ? 'Cancel' : configured ? 'Edit' : 'Set up'} />
        </button>
      </div>
      <div className="team-collapse" hidden={!expanded} inert={!expanded}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!expanded || pending || !online || !mac.trim()) return;
            void run(async () => {
              await request(machine.id, { kind: 'set', mac: mac.trim() });
              input('');
              expand(false);
              show('Address saved on this computer.');
            });
          }}
        >
          <label>
            MAC address
            <input
              aria-label={'MAC address for ' + machine.name}
              autoComplete="off"
              spellCheck={false}
              placeholder="02:AB:CD:12:34:56"
              maxLength={17}
              value={mac}
              required
              disabled={pending || !online || !expanded}
              onChange={(e) => input(e.currentTarget.value)}
            />
          </label>
          <div className="team-collapse" hidden={!configured} inert={!configured}>
            <button
              type="button"
              disabled={pending || !online || !configured}
              onClick={() =>
                void run(async () => {
                  await request(machine.id, { kind: 'forget' });
                  input('');
                  expand(false);
                  show('Address removed.');
                })
              }
            >
              Forget address
            </button>
          </div>
          <button type="submit" className="gold" disabled={pending || !online || !mac.trim()}>
            Save address
          </button>
        </form>
      </div>
      <Feedback text={message} />
    </div>
  );
}

export function WakeSettings({ state, online }: { state: Snapshot; online: boolean }) {
  return (
    <div className="setting wake-settings">
      <b>Wake-on-LAN</b>
      <p>
        Enable Wake-on-LAN on the paired computer and save its MAC address here. Wake broadcasts the address
        once on your local network without starting a task.
      </p>
      {state.machines.map((machine) => (
        <WakeMachine
          key={machine.id}
          machine={machine}
          online={online}
          configured={!!state.wakeConfigured?.includes(machine.id)}
        />
      ))}
    </div>
  );
}
