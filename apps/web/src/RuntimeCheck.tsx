import { apiPath } from './api';
import './runtime-check.css';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import { useState } from 'react';
import {
  gpuBackend,
  type CardRuntime,
  type RuntimePhase,
} from '../../../packages/worker/src/runtime-evidence.ts';

// Both labels share a grid cell until the previous text finishes fading.
export function RuntimeText({ text }: { text: string }) {
  const [pair, change] = useState({ before: '', current: text });
  if (text !== pair.current) change({ before: pair.current, current: text });
  return (
    <span className="runtime-copy" key={text}>
      {pair.before && <span aria-hidden="true">{pair.before}</span>}
      <span>{text}</span>
    </span>
  );
}

const labels = { cuda: 'CUDA', rocm: 'HIP', metal: 'MPS' };
const outcome = (ok?: boolean) => (ok === undefined ? 'unknown' : ok ? 'passed' : 'failed');

export function RuntimeLabel({ name, card }: { name: string; card?: CardRuntime | null }) {
  const backend = gpuBackend(name);
  if (!backend) return null;
  return (
    <small>
      <RuntimeText
        text={
          (backend === 'metal' ? 'MPS' : labels[backend] + ' memory ' + outcome(card?.driver)) +
          ' · PyTorch ' +
          outcome(card?.torch)
        }
      />
    </small>
  );
}

const messages: Record<RuntimePhase, string> = {
  idle: 'Test the host’s GPU driver and PyTorch without downloading anything.',
  checking: 'Checking the host GPU (up to 30 seconds)…',
  missing: 'Python 3 was not found outside the project. Check PATH.',
  unknown: 'No matching result. Check the driver and host Python installation.',
  expired: 'Results expired. Run the check again.',
  complete: 'These results expire after 30 minutes.',
  cancelled: 'GPU check stopped. No result was saved.',
};

const projectMessages: Record<RuntimePhase, string> = {
  ...messages,
  idle: 'Test PyTorch in this project’s .venv without installing packages.',
  checking: 'Testing PyTorch in .venv (up to 30 seconds)…',
  missing: 'Hive couldn’t verify the Python launcher or packages in .venv.',
  unknown: 'No match. Check the installed PyTorch build and the GPU driver.',
  complete: 'Results apply only to this .venv and expire after 30 minutes.',
};

export function RuntimeCheck({
  state,
  busy,
  project = false,
}: {
  state: Snapshot;
  busy: boolean;
  project?: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const check = project ? state.hardware?.projectCheck : state.hardware;
  const phase = check?.phase ?? 'idle';
  const cards = state.specs?.gpus ?? [];
  const task = state.handoff?.state;
  const blocked =
    state.inventoryStatus === 'collecting'
      ? 'Detecting graphics hardware…'
      : state.inventoryStatus !== 'ready' || !cards.some((gpu) => gpuBackend(gpu.name))
        ? 'No supported NVIDIA, AMD or Apple GPU detected.'
        : state.hardware?.local.onBattery
          ? 'Connect this computer to power before testing.'
          : task && !['done', 'failed'].includes(task.phase)
            ? 'Finish or withdraw the paired task before testing.'
            : state.hardware?.local.gpuPause === 'inventory'
              ? 'GPU inventory changed. Refresh hardware in Machine activity.'
              : state.hardware?.local.gpuPause
                ? 'Check the GPU and battery limits before testing.'
                : busy
                  ? 'Available once this computer is online and idle.'
                  : '';
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const checking = phase === 'checking';
  async function request() {
    setConfirm(false);
    setPending(true);
    setError('');
    try {
      const res = await fetch(apiPath('/api/runtimes'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(checking ? 'cancel' : project ? 'check-trusted-project' : 'start'),
      });
      if (!res.ok) setError(String(await res.json()));
    } catch {
      setError('Could not reach this computer. Try again.');
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="setting native-check">
      <div className="setting-line">
        <b>{project ? 'Project PyTorch' : 'Host GPU'}</b>
        <button
          type="button"
          disabled={pending || (!checking && !!blocked && !confirm)}
          aria-expanded={project && !checking ? confirm : undefined}
          onClick={() => (project && !checking ? setConfirm(!confirm) : void request())}
        >
          <RuntimeText
            text={
              project
                ? checking
                  ? 'Cancel project check'
                  : confirm
                    ? 'Cancel'
                    : 'Check project PyTorch'
                : checking
                  ? 'Cancel GPU check'
                  : 'Check GPU runtimes'
            }
          />
        </button>
      </div>
      <p role="status">
        <RuntimeText
          text={
            checking
              ? (project ? projectMessages : messages).checking
              : error || blocked || (project ? projectMessages : messages)[phase]
          }
        />
      </p>
      {project && (
        <div className="team-collapse" hidden={!confirm || checking} inert={!confirm || checking}>
          <div className="project-confirm">
            <p>
              This project’s .venv runs Python, PyTorch and native libraries with your permissions. Worker
              offers share per-GPU results with paired computers.
            </p>
            <button type="button" disabled={pending || !!blocked} onClick={() => void request()}>
              Trust and run check
            </button>
          </div>
        </div>
      )}
      {cards.map(
        (gpu, i) =>
          gpuBackend(gpu.name) && (
            <div className="runtime-card" key={i}>
              <strong>{gpu.name}</strong>
              {project ? (
                <small>
                  <RuntimeText text={'Project PyTorch ' + outcome(check?.runtime?.cards[i]?.torch)} />
                </small>
              ) : (
                <RuntimeLabel name={gpu.name} card={check?.runtime?.cards[i]} />
              )}
            </div>
          ),
      )}
    </div>
  );
}
