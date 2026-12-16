import { Dropdown } from './Dropdown';
import { WakeButton } from './Wake';
import { RuntimeLabel, RuntimeText } from './RuntimeCheck';
import { machineReading, resourceMessage } from './workspaceHealth';
import { PairedTask } from './PairedTask';
import { useEffect, useRef, useState, ViewTransition } from 'react';
import { RenderTrial } from './RenderTrial';
import { RenderPlanner, Timings, isMeasuring } from './RenderPlanner';
import { Modal, useModal } from './Tools';
import {
  BatteryCharging,
  RefreshCw,
  Cpu,
  HardDrive,
  Layers,
  Microchip,
  Monitor,
  ChevronUp,
  ChevronRight,
} from 'lucide-react';
import {
  maxTurns,
  type Snapshot,
  type Thread,
  type PoolMachine,
} from '../../../packages/contracts/src/index.ts';

const gib = (value: number) => (value / 1024 ** 3).toFixed(1) + ' GiB';
function Resource({
  name,
  value,
  max,
  detail,
  children,
}: {
  name: string;
  value: number;
  max: number;
  detail: string;
  children: React.ReactNode;
}) {
  return (
    <section className="resource">
      <div>
        {children}
        <strong>{name}</strong>
        <span>{detail}</span>
      </div>
      {max > 0 && <meter aria-label={name} min={0} max={max} value={value} />}
    </section>
  );
}

function loadLabel(load: import('../../../packages/contracts/src/compute.ts').CardLoad | null | undefined) {
  return load
    ? ' · ' + Math.round(load.utilization * 100) + '% in use · ' + gib(load.freeBytes) + ' free'
    : '';
}
const agents = (count: number) => count + ' ' + (count === 1 ? 'agent' : 'agents');
const active = (state: Snapshot) =>
  state.hardware?.local.agents ?? state.threads.filter((t) => t.active && t.provider !== 'demo').length;
const activity = (state: Snapshot, online: boolean) =>
  state.service?.writeFailed ? 'Work stopped' : online ? agents(active(state)) : 'Offline';
type PoolProps = { state: Snapshot; open: (id: string) => void; online: boolean };
const age = (m: PoolMachine) => (m.lastReportAt ? new Date(m.lastReportAt).toLocaleString() : null);
function current(m: PoolMachine, online: boolean) {
  return online && m.lastReportAt && Date.now() - m.lastReportAt <= 30000 ? m.activity : null;
}
export function MachineList({ state, open, online }: PoolProps) {
  return (
    <div className="machine-list">
      <button onClick={() => open('local')}>
        <i className={online ? 'running' : ''} />
        <span>
          {state.machine}
          <small>This computer</small>
        </span>
        <small>{activity(state, online)}</small>
        <ChevronRight size={13} />
      </button>
      {state.machines.map((m) => {
        const status = current(m, online);
        return (
          <button key={m.id} onClick={() => open(m.id)}>
            <i className={status ? 'running' : ''} />
            <span>
              {m.name}
              <small>{m.capabilities?.os ?? 'Paired machine'}</small>
            </span>
            <small>{status ? agents(status.agents) : 'No live data'}</small>
            <ChevronRight size={13} />
          </button>
        );
      })}
    </div>
  );
}

export function MachineControl({ state, open, online }: PoolProps) {
  const [expanded, toggle] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => toggle(false);
  useEffect(() => {
    if (!expanded) return;
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        ref.current?.querySelector<HTMLButtonElement>('.pool-toggle')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [expanded]);
  const reading = machineReading(state, online, state.render?.now ?? Date.now());
  const cpu = reading.cpu === null ? resourceMessage[reading.issue] : Math.round(reading.cpu) + '% CPU';
  const choose = (id: string) => {
    close();
    open(id);
  };
  return (
    <div className="machine-control" ref={ref}>
      <button
        className="machine"
        data-tip={state.machine + ' · ' + (state.service?.writeFailed ? 'Could not save changes' : cpu)}
        aria-label={'Machine activity · ' + state.machine}
        onClick={() => choose('local')}
      >
        <span className="machine-icon">
          <Monitor size={17} />
          <i className={online ? 'running' : 'failed'} />
        </span>
        <div>
          <strong>{state.machine}</strong>
          <small>{activity(state, online)}</small>
        </div>
      </button>
      <button
        className="pool-toggle"
        aria-label="Machine pool"
        data-tip="Machine pool"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        <ChevronUp size={15} />
      </button>
      {expanded && (
        <section className="pool-list" aria-label="Machines">
          <div className="row">
            Machines <small>{state.machines.length + 1}</small>
          </div>
          <MachineList state={state} open={choose} online={online} />
        </section>
      )}
    </div>
  );
}

function Remote({ machine: m, online, wake }: { machine?: PoolMachine; online: boolean; wake?: boolean }) {
  if (!m) return <p>This machine is no longer in the pool.</p>;
  const status = current(m, online),
    spec = m.capabilities;
  return (
    <div className="machine-panel">
      <div className="system-id">
        <Monitor size={18} />
        <div>
          <strong>{m.name}</strong>
          <small>{spec ? spec.os + ' · ' + spec.arch : 'Paired machine'}</small>
        </div>
        <b>{status ? agents(status.agents) : 'No live data'}</b>
      </div>
      <small>{age(m) ? 'Last report · ' + age(m) : 'Waiting for the first report.'}</small>
      <div className="team-collapse" hidden={!wake || !!status} inert={!wake || !!status}>
        <WakeButton machine={m} online={online} />
      </div>
      {status && (
        <Resource
          name="CPU"
          value={status.cpuPercent}
          max={100}
          detail={Math.round(status.cpuPercent) + '% in use'}
        >
          <Cpu size={15} />
        </Resource>
      )}
      {spec && (
        <>
          <small>{spec.logicalCores} logical processors</small>
          <Resource
            name="Memory"
            value={status ? spec.memoryBytes - status.memoryAvailable : 0}
            max={status ? spec.memoryBytes : 0}
            detail={(status ? gib(status.memoryAvailable) + ' free of ' : '') + gib(spec.memoryBytes)}
          >
            <Layers size={15} />
          </Resource>
          {status && status.diskTotal > 0 && (
            <Resource
              name="Storage"
              value={status.diskTotal - status.diskAvailable}
              max={status.diskTotal}
              detail={gib(status.diskAvailable) + ' free of ' + gib(status.diskTotal)}
            >
              <HardDrive size={15} />
            </Resource>
          )}
          <section className="resource">
            <div>
              <Microchip size={15} />
              <strong>Graphics</strong>
            </div>
            {spec.gpus.length ? (
              spec.gpus.map((gpu, i) => (
                <div className="adapter" key={i}>
                  {gpu.name}
                  <small>
                    {gpu.vramBytes ? gib(gpu.vramBytes) + ' VRAM' : 'VRAM unavailable'}
                    {loadLabel(status?.gpuLoad?.[i])}
                  </small>
                  <RuntimeLabel name={gpu.name} card={status?.runtime?.cards[i]} />
                </div>
              ))
            ) : (
              <small>No adapter reported</small>
            )}
            {spec.render && <Timings record={spec.render} />}
            {spec.encoders.length > 0 && <small>Encoders · {spec.encoders.join(', ')}</small>}
          </section>
        </>
      )}
    </div>
  );
}

export function Machine({
  id,
  online,
  state,
  running,
  saveConcurrency,
  refresh,
  testEncoders,
  close,
  open,
  stop,
}: {
  id: string;
  online: boolean;
  state: Snapshot;
  running: Thread[];
  saveConcurrency: (limit: number, shared: boolean) => Promise<unknown>;
  refresh: () => void;
  testEncoders: () => void;
  close: () => void;
  open: (id: string) => void;
  stop: () => void;
}) {
  const modal = useModal(close);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const changeConcurrency = async (limit: number, shared: boolean) => {
    setSaveError(false);
    setSaving(true);
    try {
      await saveConcurrency(limit, shared);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };
  const [tab, showTab] = useState<'overview' | 'planner' | 'trial'>(
    state.trial || state.batch?.active || state.batch?.record ? 'trial' : 'overview',
  );
  const { host, specs, inventoryStatus } = state;
  const reading = machineReading(state, online, state.render?.now ?? Date.now());
  const missing = state.service?.writeFailed
    ? 'Work stopped'
    : !online
      ? 'Offline'
      : !reading.fresh
        ? 'Stale reading'
        : 'Unavailable';
  const { encoder } = state;
  const checkingBlocked =
    !online ||
    (!!state.trial && !['done', 'stopped'].includes(state.trial.phase)) ||
    isMeasuring(state.render) ||
    encoder === 'testing' ||
    state.hardware?.phase === 'checking' ||
    state.hardware?.projectCheck?.phase === 'checking' ||
    running.length > 0;
  const graphics = specs?.graphicsStatus === 'detected';
  if (id !== 'local')
    return (
      <Modal title="Machine activity" modal={modal}>
        <Remote
          key={id}
          machine={state.machines.find((m) => m.id === id)}
          online={online}
          wake={state.wakeConfigured?.includes(id)}
        />
      </Modal>
    );
  return (
    <Modal
      title="Machine activity"
      modal={modal}
      actions={
        <button
          aria-label="Refresh hardware"
          data-tip="Refresh hardware"
          disabled={
            inventoryStatus === 'collecting' ||
            state.hardware?.phase === 'checking' ||
            state.hardware?.projectCheck?.phase === 'checking' ||
            !online
          }
          onClick={refresh}
        >
          <RefreshCw size={15} />
        </button>
      }
    >
      {state.render && (
        <div className="machine-switch">
          <button aria-pressed={tab === 'overview'} onClick={() => showTab('overview')}>
            Overview
          </button>
          <button aria-pressed={tab === 'planner'} onClick={() => showTab('planner')}>
            Render planner{isMeasuring(state.render) ? ' · Running' : ''}
          </button>
          <button aria-pressed={tab === 'trial'} onClick={() => showTab('trial')}>
            Video trial
          </button>
        </div>
      )}
      {tab === 'trial' && <RenderTrial state={state} online={online} />}
      {tab === 'planner' && state.render && (
        <RenderPlanner state={state} online={online} render={state.render} />
      )}
      <section className="machine-panel" hidden={tab !== 'overview' && !!state.render}>
        <div className="system-id">
          <Monitor size={19} />
          <div>
            <strong>{state.machine}</strong>
            <small>
              {specs
                ? specs.os + ' · ' + specs.arch
                : inventoryStatus === 'collecting'
                  ? 'Detecting hardware…'
                  : 'System details unavailable'}
            </small>
          </div>
          <b>{activity(state, online)}</b>
        </div>
        <section className="turn-settings">
          <label>
            Simultaneous turns
            <Dropdown
              disabled={!online || saving || state.limitLocked}
              value={String(state.limit)}
              onChange={(value) => void changeConcurrency(Number(value), state.sharedTurns !== false)}
              aria-label="Simultaneous turns"
              options={Array.from({ length: maxTurns }, (_, i) => ({
                value: String(i + 1),
                label: String(i + 1),
              }))}
            />
          </label>
          {state.limitLocked && <small>Set by HIVE_LIMIT</small>}
          <label>
            <input
              type="checkbox"
              checked={state.sharedTurns !== false}
              disabled={!online || saving}
              onChange={(e) => void changeConcurrency(state.limit, e.target.checked)}
            />
            Run threads together in the same folder
          </label>
          <ViewTransition>
            <small>
              {state.sharedTurns !== false
                ? 'Threads in the project folder can edit the same files concurrently.'
                : 'Only one thread at a time can edit the project folder once running turns finish.'}
              {state.coordination?.isolation &&
                state.coordination.isolate &&
                ' New threads default to separate worktrees.'}
            </small>
          </ViewTransition>
          {saveError && <div role="alert">Couldn’t save thread settings. Try again.</div>}
        </section>
        <PairedTask state={state} online={online} open={(thread) => void modal.dismiss(() => open(thread))} />
        <Resource
          name="CPU"
          value={reading.cpu ?? 0}
          max={reading.cpu === null ? 0 : 100}
          detail={reading.cpu === null ? missing : Math.round(reading.cpu) + '% in use'}
        >
          <Cpu size={15} />
        </Resource>
        {specs && (
          <small>
            {specs.cpu}
            <br />
            {specs.physicalCores ? specs.physicalCores + ' cores · ' : ''}
            {specs.logicalCores} logical processors
          </small>
        )}
        <Resource
          name="Memory"
          value={host.memoryTotal - host.memoryAvailable}
          max={reading.memory === null ? 0 : host.memoryTotal}
          detail={
            reading.memory === null
              ? missing
              : gib(host.memoryAvailable) + ' free of ' + gib(host.memoryTotal)
          }
        >
          <Layers size={15} />
        </Resource>
        <Resource
          name="Storage"
          value={host.diskTotal - host.diskAvailable}
          max={reading.disk === null ? 0 : host.diskTotal}
          detail={
            reading.disk === null ? missing : gib(host.diskAvailable) + ' free of ' + gib(host.diskTotal)
          }
        >
          <HardDrive size={15} />
        </Resource>
        <code>{state.project}</code>
        <section className="resource">
          <div>
            <Microchip size={15} />
            <strong>Graphics</strong>
          </div>
          {graphics ? (
            specs.gpus.map((gpu, i) => (
              <div key={i} className="adapter">
                <b>{gpu.name}</b>
                <small>
                  {gpu.vramBytes ? gib(gpu.vramBytes) + ' VRAM' : 'VRAM unavailable'}
                  {online && loadLabel(state.hardware?.cards[i])}
                  {gpu.driver ? ' · Driver ' + gpu.driver : ''}
                </small>
                <RuntimeLabel name={gpu.name} card={state.hardware?.runtime?.cards[i]} />
              </div>
            ))
          ) : (
            <small>
              {!specs && inventoryStatus === 'collecting'
                ? 'Scanning adapters…'
                : specs?.graphicsStatus === 'none'
                  ? 'No adapter detected'
                  : 'Adapter details unavailable'}
            </small>
          )}
          <div style={{ marginTop: 10 }}>
            <button className="lit" type="button" disabled={checkingBlocked} onClick={testEncoders}>
              {encoder === 'testing' ? 'Testing…' : 'Test H.264 encoding'}
            </button>
          </div>
          <small role="status">
            {encoder === 'testing'
              ? 'Encoding generated frames on this machine…'
              : !encoder
                ? 'FFmpeg tests 12 generated frames without reading project files.'
                : encoder.status === 'verified'
                  ? 'Verified H.264 · ' + encoder.verified.join(', ')
                  : encoder.status === 'missing'
                    ? 'FFmpeg was not found on PATH.'
                    : encoder.status === 'unsupported'
                      ? 'No supported hardware encoder in this FFmpeg build.'
                      : 'No hardware encoder completed the test.'}
          </small>
        </section>
        <div
          className="team-collapse"
          hidden={!specs?.battery && reading.battery !== true && reading.charge === null}
        >
          <p className="machine-power">
            <BatteryCharging size={15} />
            <RuntimeText
              text={
                (reading.charge === null ? '' : reading.charge + '% · ') +
                (reading.battery === null ? 'Power unknown' : reading.battery ? 'On battery' : 'Plugged in')
              }
            />
          </p>
        </div>
        {!!specs?.warnings.length && (
          <details>
            <summary>Detection notes</summary>
            {specs.warnings.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </details>
        )}
        <section className="resource">
          <strong>Installed agents</strong>
          <small>
            {state.installed
              .filter((p) => p !== 'demo')
              .map((p) => (p === 'codex' ? 'Codex' : 'Claude Code'))
              .join(' · ') || 'No supported CLI detected'}
          </small>
        </section>
        <div className="workload">
          <h4>Active threads · {running.length}</h4>
          <small>
            <RuntimeText
              text={
                'Up to ' +
                state.limit +
                ' simultaneous turns' +
                (online && state.service ? ' · ' + state.service.live + ' occupied' : '')
              }
            />
          </small>
        </div>
        {running.map((x) => (
          <button key={x.id} className="child" onClick={() => void modal.dismiss(() => open(x.id))}>
            {x.title} · {x.status}
          </button>
        ))}
        {state.threads.some((t) => running.includes(t) || t.schedule || t.wakeAt || t.queue.length > 0) && (
          <button className="danger" onClick={stop}>
            Stop all work
          </button>
        )}
      </section>
    </Modal>
  );
}
