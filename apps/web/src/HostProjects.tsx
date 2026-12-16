import { useState, ViewTransition } from 'react';
import { Folder, Monitor, X } from 'lucide-react';
import type {
  HostProject,
  HostProjects,
  HostProjectRequest,
} from '../../../packages/contracts/src/host-projects';
import { githubRepository, folderName } from '../../../packages/contracts/src/projects';
import { visitProject } from './api';
import { Modal, useModal } from './Tools';
import './projects.css';

export function projectStatus(p: HostProject) {
  return p.unavailable
    ? 'Unavailable'
    : !p.open
      ? 'Closed'
      : (p.current ? 'Current' : 'Running') + ' · ' + p.working + ' working · ' + p.waiting + ' waiting';
}

export async function changeProject(action: HostProjectRequest) {
  const post = (request: HostProjectRequest) =>
    fetch('/api/host-projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
  let response = await post(action);
  if (action.kind === 'close' && response.status === 409) {
    if (!confirm('Closing this project stops its agents and queued work. Close it anyway?')) return false;
    response = await post({ ...action, force: true });
  }
  if (!response.ok) {
    // The host explains a refusal in plain words, such as a missing folder.
    const reason: unknown = await response.json().catch(() => undefined);
    throw Error(typeof reason === 'string' ? reason : '');
  }
  if (action.kind !== 'close') return ((await response.json()) as { id: string }).id;
}

export function HostPicker({
  host,
  close,
  refresh,
  confirmSwitch,
  startHere,
}: {
  host: HostProjects;
  close(): void;
  refresh(): Promise<void>;
  confirmSwitch(): boolean;
  startHere?: () => void;
}) {
  const modal = useModal(close);
  const [query, edit] = useState('');
  const [busy, setBusy] = useState('');
  const [error, fail] = useState('');
  const term = query.trim();
  const repo = githubRepository(term);
  const folder = /^(?:~?\/|[a-z]:[\\/])/i.test(term);
  const existing = host.projects.find((p) =>
    repo ? p.repo?.toLowerCase() === repo.toLowerCase() : p.name === term,
  );
  async function run(action: HostProjectRequest) {
    if (busy) return;
    const current = 'id' in action && host.projects.some((p) => p.current && p.id === action.id);
    if (current && action.kind === 'open') return modal.dismiss(startHere);
    if ((action.kind !== 'close' || current) && !confirmSwitch()) return;
    fail('');
    setBusy(
      action.kind === 'clone'
        ? 'Cloning ' + action.repo + '… This can take a few minutes.'
        : action.kind === 'close'
          ? 'Closing project…'
          : 'Opening project…',
    );
    try {
      const id = await changeProject(action);
      if (id === false) return;
      if (modal.dialog.current?.open && !modal.dialog.current.inert) {
        if (id) return visitProject(id);
        if (current && action.kind === 'close')
          return visitProject(host.projects.find((p) => p.open && !p.current)?.id);
      }
      await refresh();
    } catch (error) {
      fail(
        (error instanceof Error && !(error instanceof TypeError) && error.message) ||
          (action.kind === 'close'
            ? 'Could not close this project. Try again.'
            : 'Could not open this project. Check the folder or repository and try again.'),
      );
    } finally {
      setBusy('');
    }
  }
  const action: HostProjectRequest | undefined = existing
    ? { kind: 'open', id: existing.id }
    : folder
      ? { kind: 'folder', path: term }
      : repo
        ? { kind: 'clone', repo }
        : folderName(term)
          ? { kind: 'create', name: term }
          : undefined;
  const hint =
    error ||
    busy ||
    'Enter a folder path on ' +
      host.machine +
      ', owner/repo to clone, or a new name to create in ' +
      host.folder +
      '.';
  return (
    <Modal title={startHere ? 'Projects' : 'Open project'} modal={modal}>
      <div className="projects host-picker">
        <div className="host-name">
          <Monitor size={16} />
          {host.machine}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (action) void run(action);
          }}
        >
          <label>
            <Folder size={16} />
            <input
              autoFocus
              value={query}
              maxLength={4096}
              aria-label="Folder path, repository or project name"
              placeholder="~/folder, owner/repo or name"
              onChange={(e) => {
                edit(e.target.value);
                fail('');
              }}
            />
          </label>
          <button
            className="gold"
            disabled={!!busy || !action || !!existing?.unavailable || !!(existing?.current && !startHere)}
          >
            {action?.kind === 'clone' ? 'Clone' : action?.kind === 'create' ? 'Create' : 'Open'}
          </button>
        </form>
        <small className="project-hint" role={error ? 'alert' : 'status'}>
          {hint}
        </small>
        <h3>Saved projects</h3>
        <div className="project-results">
          {host.projects.map((p) => (
            <ViewTransition key={p.id} default="thread-move">
              <div
                className="project-match"
                hidden={
                  !!term &&
                  ![p.name, p.repo].some((text) => text?.toLowerCase().includes((repo || term).toLowerCase()))
                }
              >
                <div className="host-row">
                  <button
                    data-current={p.current && !startHere}
                    disabled={!!busy || !!p.unavailable || (p.current && !startHere)}
                    onClick={() => run({ kind: 'open', id: p.id })}
                  >
                    <Folder size={16} />
                    <span>
                      <b>{p.repo || p.name}</b>
                      <small data-waiting={!!p.waiting}>{projectStatus(p)}</small>
                    </span>
                  </button>
                  {p.open && (
                    <button
                      aria-label={'Close ' + p.name}
                      data-tip="Close project"
                      disabled={!!busy}
                      onClick={() => run({ kind: 'close', id: p.id })}
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              </div>
            </ViewTransition>
          ))}
        </div>
      </div>
    </Modal>
  );
}
