import { useLayoutEffect, useEffect, useState, useRef, ViewTransition, startTransition } from 'react';
import { KeyRound } from 'lucide-react';
import {
  secretAction,
  type SecretAction,
  type SecretRequest,
  type SavedSecrets,
} from '../../../packages/contracts/src/secrets';
import type { Thread } from '../../../packages/contracts/src/index';
import { apiPath } from './api';
import { Modal, useModal } from './Tools';
import './secrets.css';

async function savedKeys(): Promise<SavedSecrets> {
  const response = await fetch(apiPath('/api/secrets'), { cache: 'no-store' });
  if (!response.ok) throw Error();
  return response.json();
}
function post(action: SecretAction) {
  const body = JSON.stringify(secretAction.parse(action));
  return fetch(apiPath('/api/secrets'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  }).then((response) => {
    if (!response.ok) throw Error();
  });
}
function protection(level: SavedSecrets['protection']) {
  switch (level) {
    case 'file':
      return 'Saved keys are encrypted on disk and only as safe as the user account on this computer.';
    case 'keychain':
      return 'The desktop sign-in protects saved keys.';
    case 'none':
      return 'This computer can’t save keys for reuse.';
  }
}
export function SavedKeys() {
  const [data, set] = useState<SavedSecrets>();
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    savedKeys()
      .then((value) => {
        if (active) startTransition(() => set(value));
      })
      .catch(() => {
        if (active) fail('Could not load saved keys.');
      });
    return () => {
      active = false;
    };
  }, []);
  async function forget(name: string) {
    setBusy(true);
    fail('');
    try {
      await post({ kind: 'forget', name });
      startTransition(() => set((old) => old && { ...old, saved: old.saved.filter((k) => k.name !== name) }));
    } catch {
      fail('Could not forget the key. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <ViewTransition default="thread-move">
      <div className="saved-keys">
        <small role="status">{error || (data ? protection(data.protection) : 'Loading saved keys…')}</small>
        {data?.saved.map((k) => (
          <div key={k.name}>
            <span>
              <code>{k.name}</code>
              <small>Saved {new Date(k.savedAt).toLocaleDateString()}</small>
            </span>
            <button disabled={busy} onClick={() => forget(k.name)} aria-label={'Forget ' + k.name}>
              Forget
            </button>
          </div>
        ))}
      </div>
    </ViewTransition>
  );
}

type Review = { thread: string; request: SecretRequest };
export function KeyRequests({
  threads,
  lead,
  project,
  machine,
  disabled,
  notify,
}: {
  threads: Thread[];
  lead: string;
  project: string;
  machine: string;
  disabled: boolean;
  notify: (message: string) => void;
}) {
  const [review, open] = useState<Review>();
  const requests = threads.flatMap((t) =>
    t.status === 'approval' && t.secretRequest && (t.id === lead || t.parent === lead)
      ? [{ thread: t.id, request: t.secretRequest }]
      : [],
  );
  return (
    <>
      <ViewTransition default="thread-move">
        {requests.length > 0 && (
          <div className="approval key-requests">
            {requests.map((item) => (
              <div key={item.request.id}>
                <div>
                  <strong>
                    <KeyRound size={14} />
                    {item.thread === lead ? 'Agent' : 'Team member'} requesting{' '}
                    {item.request.keys.length === 1 ? 'a key' : 'keys'}
                  </strong>
                  <p>
                    <bdi>{item.request.keys[0]?.reason}</bdi>
                  </p>
                </div>
                <button
                  className="gold"
                  aria-haspopup="dialog"
                  disabled={disabled}
                  onClick={() => open(item)}
                >
                  Review keys
                </button>
              </div>
            ))}
          </div>
        )}
      </ViewTransition>
      {review && (
        <KeyDialog
          {...review}
          project={project}
          machine={machine}
          withdrawn={!requests.some((x) => x.thread === review.thread && x.request.id === review.request.id)}
          disabled={disabled}
          close={() => open(undefined)}
          notify={notify}
        />
      )}
    </>
  );
}

function clearFields(form: HTMLFormElement | null) {
  form?.querySelectorAll<HTMLInputElement>('input[data-private]').forEach((field) => {
    field.value = '';
  });
}
function KeyDialog({
  thread,
  request,
  project,
  machine,
  withdrawn,
  disabled,
  close,
  notify,
}: Review & {
  project: string;
  machine: string;
  withdrawn: boolean;
  disabled: boolean;
  close: () => void;
  notify: (message: string) => void;
}) {
  const modal = useModal(close);
  const form = useRef<HTMLFormElement>(null);
  const [level, setLevel] = useState<SavedSecrets['protection']>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const submitting = useRef(false);
  const { action, keys } = request;
  useEffect(() => {
    savedKeys()
      .then((data) => setLevel(data.protection))
      .catch(() => setLevel('none'));
  }, []);
  useLayoutEffect(() => {
    const el = form.current;
    const clear = () => clearFields(el);
    window.addEventListener('pagehide', clear);
    return () => {
      clear();
      window.removeEventListener('pagehide', clear);
    };
  }, []);
  function dismiss() {
    clearFields(form.current);
    return modal.dismiss();
  }
  useLayoutEffect(() => {
    if (withdrawn && !modal.dialog.current?.inert) {
      if (!submitting.current) notify('The agent no longer needs these keys.');
      void dismiss();
    }
  }, [withdrawn]);
  async function submit(answer: boolean) {
    if (submitting.current || withdrawn || disabled) return;
    const el = form.current!;
    submitting.current = true;
    setBusy(true);
    fail('');
    try {
      const base = { thread, request: request.id };
      const pending = answer
        ? post({
            ...base,
            kind: 'answer',
            values: Object.fromEntries(
              Array.from(el.querySelectorAll<HTMLInputElement>('input[data-private]:enabled'), (field) => [
                field.dataset.private!,
                field.value,
              ]),
            ),
            save: Array.from(
              el.querySelectorAll<HTMLInputElement>('input[type=checkbox]:enabled:checked'),
              (field) => field.value,
            ),
          })
        : post({ ...base, kind: 'decline' });
      clearFields(el);
      await pending;
      void dismiss();
    } catch {
      clearFields(el);
      submitting.current = false;
      setBusy(false);
      fail(
        answer
          ? 'Could not submit. Check the request and enter the keys again.'
          : 'Could not decline. Try again.',
      );
    }
  }
  return (
    <Modal title="Private keys" modal={{ ...modal, dismiss }}>
      <form
        ref={form}
        className="key-window"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(true);
        }}
      >
        <div className="key-target">
          <span>Project</span>
          <bdi>{project}</bdi>
          <span>Computer</span>
          <bdi>{machine}</bdi>
        </div>
        <strong>{action.kind === 'command' ? 'Agent’s command' : 'Agent’s destination file'}</strong>
        <pre tabIndex={0} dir="ltr">
          {action.kind === 'command' ? action.command : action.file}
        </pre>
        <small>
          {action.kind === 'command'
            ? 'Check the command. It can send keys elsewhere.'
            : 'Programs with access to this file can read its keys.'}{' '}
          Keys stay out of chat.
        </small>
        {keys.map((k) => (
          <KeyField key={k.name} item={k} save={!!level && level !== 'none'} busy={busy} />
        ))}
        <small role="status">{error || (level && protection(level))}</small>
        <div className="key-actions">
          <button type="button" disabled={busy || disabled} onClick={() => submit(false)}>
            Decline
          </button>
          <button className="gold" disabled={busy || disabled}>
            {action.kind === 'command'
              ? keys.length === 1
                ? 'Run with key'
                : 'Run with keys'
              : 'Save to ' + action.file}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function KeyField({
  item,
  save,
  busy,
}: {
  item: SecretRequest['keys'][number];
  save: boolean;
  busy: boolean;
}) {
  const [replace, setReplace] = useState(!item.saved);
  const [visible, show] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (item.saved && replace) input.current?.focus();
  }, [item.saved, replace]);
  useLayoutEffect(() => {
    if (busy) show(false);
  }, [busy]);
  return (
    <fieldset disabled={busy}>
      <strong>
        Agent’s request · <bdi>{item.label}</bdi>
      </strong>
      <code>{item.name}</code>
      <p>
        <bdi>{item.reason}</bdi>
      </p>
      {item.saved && (
        <div className="key-saved">
          Saved
          <button
            type="button"
            onClick={() => {
              if (input.current) input.current.value = '';
              show(false);
              setReplace(!replace);
            }}
          >
            {replace ? 'Use saved key' : 'Replace'}
          </button>
        </div>
      )}
      <div className="project-match" hidden={!replace}>
        <div>
          <div className="key-entry">
            <input
              ref={input}
              disabled={!replace}
              required={replace}
              data-private={item.name}
              aria-label={item.name}
              type={visible ? 'text' : 'password'}
              placeholder="Paste key"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              data-1p-ignore=""
              data-lpignore="true"
              data-bwignore="true"
              data-form-type="other"
            />
            <button type="button" aria-pressed={visible} disabled={!replace} onClick={() => show(!visible)}>
              {visible ? 'Hide' : 'Show'}
            </button>
          </div>
          <div className="project-match" hidden={!save}>
            <div>
              <label>
                <input type="checkbox" value={item.name} disabled={!replace || !save} />
                Save for this project
              </label>
            </div>
          </div>
        </div>
      </div>
    </fieldset>
  );
}
