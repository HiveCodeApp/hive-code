import { useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Cpu, Microchip, ChevronDown, Clock3 } from 'lucide-react';
import { taskDuration, type TaskDuration } from '../../../packages/contracts/src/task-placement.ts';
import { RuntimeText } from './RuntimeCheck';
import { Modal, useModal } from './Tools';
import { fitCompute } from '../../../packages/worker/src/compute-fit.ts';
import { taskIntent, poolHosts, type ComputeChoice } from '../../../packages/contracts/src/compute.ts';
import type { Provider, Snapshot, Thread } from '../../../packages/contracts/src/index.ts';
import './task-hardware.css';

const modes: [ComputeChoice, string][] = [
  ['auto', 'Auto'],
  ['cpu', 'CPU only'],
  ['gpu', 'Require GPU'],
];
const labels = { cpu: 'CPU', 'prefer-gpu': 'GPU optional', 'require-gpu': 'GPU required' };

// Keep the label through the closing transition so wrapping on narrow screens
// doesn't change the row's height partway through a reversal.
export function RoutePreview({
  name,
  provider,
  faster,
  disabled,
  keep,
}: {
  name?: string;
  provider: string;
  faster?: 'cpu' | 'gpu';
  disabled: boolean;
  keep: () => void;
}) {
  const [last, remember] = useState({ name, provider, faster });
  useLayoutEffect(() => {
    if (name) remember({ name, provider, faster });
  }, [name, provider, faster]);
  const target = name ? { name, provider, faster } : last;
  return (
    <div className="route-slot" role="status" inert={!name}>
      <div>
        <div className="route-preview">
          <span>
            Send to <strong>{target.name}</strong> · {target.provider}
            <small>
              <RuntimeText
                text={
                  (target.faster ? 'Faster on ' + target.faster.toUpperCase() + ' · ' : '') +
                  'Shares the prompt, Git revision and hardware choice. Edits stay on the worker.'
                }
              />
            </small>
          </span>
          <button type="button" disabled={disabled || !name} onClick={keep}>
            Keep here
          </button>
        </div>
      </div>
    </div>
  );
}

function elapsed(ms: number) {
  if (ms < 1000) return ms + ' ms';
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' s';
  return (ms / 60000).toFixed(1) + ' min';
}

function DurationLine({ sample }: { sample?: TaskDuration }) {
  const text =
    sample &&
    elapsed(sample.medianMs) +
      (sample.samples === 1
        ? ' total · 1 similar task'
        : ' median total · ' + sample.samples + ' similar tasks');
  const [last, remember] = useState(text);
  useLayoutEffect(() => {
    if (text) remember(text);
  }, [text]);
  return (
    <small className="duration-line" inert={!text}>
      <span>
        <RuntimeText text={text ?? last ?? ''} />
      </span>
    </small>
  );
}

export function TaskHardware({
  state,
  provider,
  thread,
  prompt,
  displayIntent,
  choice = 'auto',
  change,
  queued = false,
  disabled,
  sendTo,
  placementReason,
  selectedPeer,
  usePool,
  pinnedModel,
  pinnedWorkspace,
}: {
  state: Snapshot;
  provider: Provider;
  thread?: Thread;
  prompt: string;
  displayIntent?: ReturnType<typeof taskIntent>;
  choice?: ComputeChoice;
  change: (c: ComputeChoice) => void;
  queued?: boolean;
  disabled: boolean;
  placementReason?: string;
  selectedPeer?: string;
  usePool?: () => void;
  pinnedModel?: boolean;
  pinnedWorkspace?: boolean;
  sendTo?: (peer: string, code: string) => Promise<void>;
}) {
  const [open, show] = useState(false);
  const [error, fail] = useState('');
  const [moving, move] = useState(false);
  const modal = useModal(() => {
    show(false);
    fail('');
  });
  async function run(action: () => Promise<unknown>) {
    move(true);
    fail('');
    try {
      await action();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      move(false);
    }
  }
  const previous = thread?.lastCompute?.intent;
  const intent = useMemo(
    () => displayIntent ?? taskIntent(prompt, choice, previous),
    [displayIntent, prompt, choice, previous],
  );
  if (!state.hardware) return null;
  const routing = state.handoff?.placement;
  const local = state.hardware.local;
  const fit = fitCompute(intent, [local, ...poolHosts(state.machines, state.render?.now ?? Date.now())]);
  const here = fit.candidates[0];
  const peer = state.machines.find((m) => m.id === fit.hostId);
  const grants = state.machines.map((m) => {
    if (state.handoff?.uncertain?.some((r) => r.worker === m.id)) return;
    const g = m.activity?.taskGrant;
    return g && g.forDevice === state.handoff?.deviceId && g.expiresAt > (state.render?.now ?? Date.now())
      ? g
      : undefined;
  });
  const target = fit.candidates.find((c) => c.id === selectedPeer) ?? here;
  const Icon = target.use === 'unavailable' ? Clock3 : target.use === 'gpu' ? Microchip : Cpu;
  const label = labels[intent.demand];
  const waiting = target.use === 'unavailable' && intent.demand === 'require-gpu';
  return (
    <>
      <button
        type="button"
        className={'task-hardware' + (waiting ? ' waiting' : '')}
        aria-label={(queued ? 'Queued task hardware' : 'Task hardware') + ' · ' + label}
        aria-haspopup="dialog"
        data-tip={label + ' · ' + intent.reason}
        onClick={() => show(true)}
      >
        <Icon size={14} />
        {selectedPeer ? (
          'Paired'
        ) : waiting ? (
          <span>
            <span className="hardware-prefix">Needs </span>GPU
          </span>
        ) : here.use === 'gpu' ? (
          'GPU'
        ) : (
          'CPU'
        )}
        <ChevronDown size={11} />
      </button>
      {open &&
        createPortal(
          <Modal title="Task hardware" modal={modal}>
            <div className="hardware-detail">
              <div className="machine-switch" aria-label="Task hardware preference">
                {modes.map(([mode, name]) => (
                  <button
                    key={mode}
                    disabled={disabled || moving}
                    aria-pressed={choice === mode}
                    onClick={() => change(mode)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <strong>
                {label}
                {intent.backend !== 'any' ? ' · ' + intent.backend.toUpperCase() : ''}
                {intent.minVramBytes ? ' · ' + (intent.minVramBytes / 2 ** 30).toFixed(1) + ' GiB VRAM' : ''}
              </strong>
              <p>{intent.reason}</p>
              {fit.candidates.map((candidate, i) => {
                const machine = i ? state.machines[i - 1] : undefined;
                const best =
                  candidate.use !== 'unavailable' &&
                  candidate.id === (selectedPeer ?? (here.use === 'unavailable' ? fit.hostId : here.id));
                const badge = best ? (selectedPeer ? 'On send' : i ? 'Best fit' : 'Local') : '';
                const cost = machine ? routing?.costs[machine.id] : undefined;
                const grant = grants[i - 1];
                const worker = grant?.provider ?? provider;
                const compatible = (worker === 'demo') === (provider === 'demo');
                const sample =
                  candidate.use === 'unavailable' ||
                  intent.devicePinned ||
                  intent.environmentPinned ||
                  intent.systemPython
                    ? undefined
                    : taskDuration(routing?.durations, machine?.id ?? 'local', worker, {
                        intent,
                        use: candidate.use,
                      });
                return (
                  <section key={candidate.id}>
                    <div>
                      {candidate.use === 'gpu' ? <Microchip size={15} /> : <Cpu size={15} />}
                      <b>{machine?.name ?? 'This computer'}</b>
                      <span className="fit-badge" inert={!badge}>
                        <Check size={13} />
                        <RuntimeText text={badge} />
                      </span>
                    </div>
                    <small>
                      <RuntimeText text={candidate.reason} />
                    </small>
                    <DurationLine sample={sample} />
                    {cost && (
                      <small>
                        {cost.successRate > 0
                          ? `${(cost.overheadMs / 1000).toFixed(1)} s median setup · `
                          : ''}
                        {Math.round(cost.successRate * 100)}% delivered · {cost.samples}{' '}
                        {cost.samples === 1 ? 'task' : 'tasks'}
                      </small>
                    )}
                    {machine && state.handoff?.uncertain?.some((r) => r.worker === machine.id) && (
                      <small>
                        Review the previous task in Settings → Machines before sending more work here.
                      </small>
                    )}
                    {machine && grant && sendTo && !compatible && (
                      <small>
                        {worker === 'demo'
                          ? 'This worker is offering a demo. Select Local demo here to try it.'
                          : 'Select a connected account here to use this worker.'}
                      </small>
                    )}
                    {machine && grant && compatible && sendTo && candidate.use !== 'unavailable' && (
                      <>
                        <small>
                          Share the prompt, Git revision and hardware choice.{' '}
                          {worker === 'demo'
                            ? 'The worker uses its local demo.'
                            : `${worker === 'claude' ? 'Claude' : 'Codex'} uses the worker’s account and default model. Edits stay there.`}
                        </small>
                        <button
                          className="gold peer-send"
                          disabled={disabled || moving}
                          onClick={() => void run(() => sendTo(machine.id, grant.code))}
                        >
                          Send to {machine.name}
                        </button>
                      </>
                    )}
                  </section>
                );
              })}
              <p>
                <RuntimeText
                  text={
                    placementReason ??
                    (waiting
                      ? 'No suitable local GPU. Choose CPU only if the task supports it.'
                      : here.use === 'unavailable'
                        ? 'Hive checks local capacity again before starting.'
                        : 'Hive checks availability again when this turn starts.')
                  }
                />
              </p>
              {sendTo && routing && !selectedPeer && state.machines.length > 0 && (
                <small>Manage automatic routing for this project in Settings → Machines.</small>
              )}
              <div className="route-slot" inert={!usePool}>
                <div>
                  <button
                    type="button"
                    className="peer-send"
                    disabled={!usePool || disabled || moving}
                    onClick={usePool}
                  >
                    <RuntimeText
                      text={
                        pinnedWorkspace
                          ? 'Restore default workspace'
                          : pinnedModel
                            ? 'Use provider default for this draft'
                            : 'Use automatic routing'
                      }
                    />
                  </button>
                </div>
              </div>
              {error && <p role="alert">{error}</p>}
              {peer &&
                !state.handoff?.uncertain?.some((r) => r.worker === peer.id) &&
                ((!sendTo && !placementReason) || (sendTo && !grants.some(Boolean))) && (
                  <small>
                    {sendTo
                      ? 'On the worker, open Machine activity → Paired tasks to allow one task.'
                      : 'Use a new, unscheduled single task to send a prompt to another machine.'}
                  </small>
                )}
              {thread && <small>Auto uses this request and the last task.</small>}
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}
