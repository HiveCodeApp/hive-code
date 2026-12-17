import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Cpu, Microchip, ChevronDown, Clock3 } from 'lucide-react';
import { RuntimeText } from './RuntimeCheck';
import { Modal, useModal } from './Tools';
import { assessCompute } from '../../../packages/worker/src/compute-fit.ts';
import { taskIntent, type ComputeChoice } from '../../../packages/contracts/src/compute.ts';
import type { Snapshot, Thread } from '../../../packages/contracts/src/index.ts';
import './task-hardware.css';

const modes: [ComputeChoice, string][] = [
  ['auto', 'Auto'],
  ['cpu', 'CPU only'],
  ['gpu', 'Require GPU'],
];
const labels = { cpu: 'CPU', 'prefer-gpu': 'GPU optional', 'require-gpu': 'GPU required' };

export function TaskHardware({
  state,
  thread,
  prompt,
  displayIntent,
  choice = 'auto',
  change,
  queued = false,
  disabled,
}: {
  state: Snapshot;
  thread?: Thread;
  prompt: string;
  displayIntent?: ReturnType<typeof taskIntent>;
  choice?: ComputeChoice;
  change: (c: ComputeChoice) => void;
  queued?: boolean;
  disabled: boolean;
}) {
  const [open, show] = useState(false);
  const modal = useModal(() => show(false));
  const previous = thread?.lastCompute?.intent;
  const intent = useMemo(
    () => displayIntent ?? taskIntent(prompt, choice, previous),
    [displayIntent, prompt, choice, previous],
  );
  if (!state.hardware) return null;
  const here = assessCompute(intent, state.hardware.local);
  const Icon = here.use === 'unavailable' ? Clock3 : here.use === 'gpu' ? Microchip : Cpu;
  const label = labels[intent.demand];
  const waiting = here.use === 'unavailable' && intent.demand === 'require-gpu';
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
        {waiting ? (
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
                    disabled={disabled}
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
              <section>
                <div>
                  {here.use === 'gpu' ? <Microchip size={15} /> : <Cpu size={15} />}
                  <b>This computer</b>
                </div>
                <small>
                  <RuntimeText text={here.reason} />
                </small>
              </section>
              <p>
                <RuntimeText
                  text={
                    waiting
                      ? 'No suitable local GPU. Choose CPU only if the task supports it.'
                      : here.use === 'unavailable'
                        ? 'Hive checks local capacity again before starting.'
                        : 'Hive checks availability again when this turn starts.'
                  }
                />
              </p>
              {thread && <small>Auto uses this request and the last task.</small>}
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}
