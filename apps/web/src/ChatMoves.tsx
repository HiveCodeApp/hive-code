import { useEffect, useRef, useState, ViewTransition } from 'react';
import { Monitor } from 'lucide-react';
import type { Computers } from '../../../packages/contracts/src/computers';
import type { MoveRequest } from '../../../packages/contracts/src/moves';
import { computerName, phases } from './Computers';
import { moveLabel, placementChoice } from './computerProjects';
import { Dropdown } from './Dropdown';
import { ChatNotice } from './ChatNotice';
import { Modal, useModal } from './Tools';
import { readPreference, savePreference } from './browserPreference';

export function usePlacement(list: Computers | undefined, keepHere: boolean, unpin: () => void) {
  const [saved, save] = useState(() => readPreference('hive.runsOn') ?? 'auto');
  useEffect(() => {
    const refresh = () => save(readPreference('hive.runsOn') ?? 'auto');
    window.addEventListener('hive-preferences', refresh);
    return () => window.removeEventListener('hive-preferences', refresh);
  }, []);
  if (!window.hiveDesktop?.computers?.start || !list) return;
  const here = window.hiveDesktop.computer ?? 'local';
  const choice = keepHere ? here : saved;
  const missing = placementChoice(list, choice) !== choice;
  if (list.computers.length < 2 && !missing) return;
  return {
    choice,
    list,
    missing,
    picker: (disabled: boolean) => (
      <ViewTransition default="thread-heading">
        <Dropdown
          aria-label="Runs on"
          className="runs-on"
          value={choice}
          tip={
            'Runs on ' +
            (missing
              ? 'Unavailable'
              : choice === 'auto'
                ? 'Auto'
                : computerName(list.computers.find((c) => c.id === choice)!))
          }
          disabled={disabled}
          onChange={(id) => {
            unpin();
            save(id);
            savePreference('hive.runsOn', id);
          }}
          options={[
            {
              heading: 'Runs on',
              options: [
                ...(missing ? [{ value: choice, label: 'Unavailable', disabled: true }] : []),
                {
                  value: 'auto',
                  label: 'Auto',
                  description: "Hive picks your preferred computer unless it's busy or can't do this chat",
                },
                ...list.computers.map((c) => ({
                  value: c.id,
                  label: computerName(c),
                  disabled: c.phase !== 'connected',
                  description: [phases[c.phase], c.phase !== 'connected' && c.detail]
                    .filter(Boolean)
                    .join(' · '),
                })),
              ],
            },
          ]}
        >
          <span className="runs-label">Runs on</span>
          <Monitor size={15} />
        </Dropdown>
      </ViewTransition>
    ),
  };
}

type Move = Extract<MoveRequest, { kind: 'move' }>;
type Destination = { request: Move; name: string };
type Confirmation = Destination & { at: number };

function Handoff({
  destination: { request, name },
  close,
  run,
}: {
  destination: Destination;
  close: () => void;
  run: (request: Move) => void;
}) {
  const modal = useModal(close);
  return (
    <Modal title={`Move to ${name}`} modal={modal}>
      <form
        className="computer-form move-handoff"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const note = String(data.get('note')).trim();
          const handoff = { ...(note && { note }), start: data.has('start') };
          void modal.dismiss(() => run({ ...request, handoff }));
        }}
      >
        <p>
          The agent starts a new session there. Hive shares your recent conversation and lists any files left
          behind.
        </p>
        <label>
          Note for the agent on {name} <span>(optional)</span>
          <textarea
            name="note"
            rows={4}
            maxLength={4000}
            ref={(el) => {
              // showModal() looks for the native autofocus attribute when opening.
              if (el) el.autofocus = true;
            }}
          />
        </label>
        <label>
          <input type="checkbox" name="start" defaultChecked /> Start working right away
        </label>
        <div className="computer-actions">
          <button type="button" onClick={() => void modal.dismiss()}>
            Cancel
          </button>
          <button className="gold">Move</button>
        </div>
      </form>
    </Modal>
  );
}

export function useChatMoves(
  list: Computers | undefined,
  fail: (message: string) => void,
  blocker: (id: string) => string | undefined,
) {
  const bridge = window.hiveDesktop?.computers;
  const here = window.hiveDesktop?.computer ?? 'local';
  const destinations = bridge?.move
    ? (list?.computers.filter((c) => c.id !== here && c.phase === 'connected') ?? [])
    : [];
  const [destination, setDestination] = useState<Destination>();
  const lastMove = useRef(new Map<string, Move>());
  const [confirmation, confirm] = useState<Confirmation>();
  const modal = useModal(() => confirm(undefined));
  const requests = useRef(new Set<string>());
  const [pending, setPending] = useState<string[]>([]);
  const progress = (thread: string) =>
    bridge?.move ? list?.moves?.find((m) => m.thread === thread) : undefined;
  const busy = (id: string) => {
    const move = progress(id);
    return pending.includes(id) || (!!move && move.step !== 'failed');
  };
  function prepare(request: Move) {
    const reason = blocker(request.thread);
    if (reason) return fail(reason);
    const target = list?.computers.find((c) => c.id === request.to);
    if (target) setDestination({ request, name: computerName(target) });
  }
  function retry(thread: string, from: string, to: string) {
    const last = lastMove.current.get(thread);
    if (last?.from === from && last.to === to) return run(last);
    prepare({ kind: 'move', thread, from, to });
  }
  async function run(request: MoveRequest) {
    if (!bridge?.move || requests.current.has(request.thread) || busy(request.thread)) return;
    if (request.kind === 'move') {
      const reason = blocker(request.thread);
      if (reason) return fail(reason);
      // Retry with the same note, but always ask again before using an offline copy.
      if (!request.fromCopy) lastMove.current.set(request.thread, request);
    }
    requests.current.add(request.thread);
    setPending([...requests.current]);
    fail('');
    try {
      const reply = await bridge.move(request);
      if (reply.ok) {
        if (request.kind === 'forget-move') lastMove.current.delete(request.thread);
        return;
      }
      if ('copy' in reply && request.kind === 'move' && !request.fromCopy) {
        const source = list?.computers.find((c) => c.id === request.from);
        confirm({
          request: { ...request, fromCopy: reply.confirmation },
          at: reply.copy,
          name: source ? computerName(source) : 'the other computer',
        });
      } else fail(reply.reason);
    } catch {
      fail('Could not reach the desktop app. Try again.');
    } finally {
      requests.current.delete(request.thread);
      setPending([...requests.current]);
    }
  }
  function notice(id: string) {
    const move = progress(id);
    return (
      <ChatNotice icon={Monitor}>
        {move && (
          <ViewTransition default="thread-heading">
            <div className="move-status" role={move.step === 'failed' ? 'alert' : 'status'}>
              <strong>{moveLabel(move, list!)}</strong>
              {move.detail && <> {move.detail}</>}
              {move.step === 'failed' && (
                <div className="computer-actions">
                  <button disabled={busy(id)} onClick={() => retry(id, move.from, move.to)}>
                    Try again
                  </button>
                  <button disabled={busy(id)} onClick={() => run({ kind: 'forget-move', thread: id })}>
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          </ViewTransition>
        )}
      </ChatNotice>
    );
  }
  return {
    here,
    destinations,
    busy,
    prepare,
    notice,
    progress,
    dialog: destination ? (
      <Handoff destination={destination} close={() => setDestination(undefined)} run={run} />
    ) : (
      confirmation && (
        <Modal title="Continue from a copy?" modal={modal}>
          <div className="copy-confirm">
            <p>Continue from the copy saved on {new Date(confirmation.at).toLocaleString()}?</p>
            <p>
              Newer work on {confirmation.name} isn’t included, and Hive keeps it in a separate chat when{' '}
              {confirmation.name} is back.
            </p>
            <div className="computer-actions">
              <button onClick={() => modal.dismiss()}>Cancel</button>
              <button className="gold" onClick={() => modal.dismiss(() => void run(confirmation.request))}>
                Continue here
              </button>
            </div>
          </div>
        </Modal>
      )
    ),
  };
}
