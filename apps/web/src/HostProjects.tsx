import { useState, ViewTransition } from 'react';
import { ArrowRight, Folder, GitFork, MessageSquare, Monitor, X } from 'lucide-react';
import type {
  HostProject,
  HostProjects,
  HostProjectRequest,
} from '../../../packages/contracts/src/host-projects';
import { githubRepository, folderName, scratchProject } from '../../../packages/contracts/src/projects';
import { visitProject } from './api';
import { Modal, useModal } from './Tools';
import { openComputer } from './Computers';
import type { Computers } from '../../../packages/contracts/src/computers';
import {
  alsoElsewhere,
  OtherComputers,
  SavedHeading,
  seenLists,
  useComputerProjects,
} from './OtherComputers';
import { alsoOn, repoKey } from '../../../packages/contracts/src/computer-projects';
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
  computers,
  close,
  refresh,
  confirmSwitch,
  startHere,
}: {
  host: HostProjects;
  /** The desktop app's computers. Absent in a browser. */
  computers?: Computers;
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
  const live = useComputerProjects(computers);
  // The desktop app reads every computer now. A browser has the copy the desktop left here.
  const others = live ? live.filter((l) => !l.current) : seenLists(host.elsewhere);
  const name = computers?.computers.find((c) => c.current)?.name ?? host.label ?? host.machine;
  const elsewhere = alsoElsewhere(others);
  const here = new Set(host.projects.flatMap((p) => repoKey(p.repo) ?? []));
  // Scratch holds the chats without a project folder. It has a button of its own, as on the desktop.
  const saved = host.projects.filter((p) => p.id !== scratchProject);
  const scratch = host.projects.find((p) => p.id === scratchProject);
  const matches = (text: string) => !term || text.toLowerCase().includes((repo || term).toLowerCase());
  const matchesProject = (p: HostProject) =>
    [p.name, p.repo].some((text) => text !== undefined && matches(text));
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
  const also = action?.kind === 'clone' ? alsoOn(elsewhere(repo)) : '';
  const hint =
    error ||
    busy ||
    (startHere && !query.trim()
      ? ''
      : also
        ? 'Clone ' + repo + ' into ' + host.folder + ' on ' + name + '. ' + also + '.'
        : 'Enter a folder path on ' +
          name +
          ', owner/repo to clone, or a new name to create in ' +
          host.folder +
          '.');
  async function chooseElsewhere(list: (typeof others)[number], p: { id: string; repo?: string }) {
    if (!live) {
      // Only a copy: open the same repository here, or clone it.
      const same = host.projects.find((h) => h.repo && repoKey(h.repo) === repoKey(p.repo));
      if (same) return run({ kind: 'open', id: same.id });
      if (p.repo) return run({ kind: 'clone', repo: p.repo });
      return;
    }
    if (busy || !confirmSwitch()) return;
    fail('');
    setBusy('Opening project on ' + list.name + '…');
    try {
      await openComputer(list.id, p.id);
    } catch (error) {
      fail((error as Error).message);
    } finally {
      setBusy('');
    }
  }
  const chatButton = scratch && (
    <button
      className="project-scratch"
      data-start={!!startHere}
      hidden={scratch.current && !startHere}
      disabled={!!busy || (scratch.current && !startHere)}
      onClick={() => run({ kind: 'open', id: scratchProject })}
    >
      <MessageSquare size={15} />
      {startHere ? 'Start a chat without a project' : 'Return to scratch'}
      {(scratch.working > 0 || scratch.waiting > 0) && (
        <small data-waiting={!!scratch.waiting}>
          {scratch.working} working · {scratch.waiting} waiting
        </small>
      )}
      <ArrowRight size={15} />
    </button>
  );
  return (
    <Modal title={startHere ? 'Choose a project' : 'Open project'} modal={modal}>
      <div className="projects host-picker">
        <div className="host-name">
          <Monitor size={16} />
          {name}
        </div>
        {startHere && chatButton}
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
        <small className="project-hint" data-blank={!hint} role={error ? 'alert' : 'status'}>
          {hint}
        </small>
        <div className="project-results">
          <SavedHeading name={others.length ? name : undefined} hidden={!saved.some(matchesProject)} />
          {saved.map((p) => (
            <ViewTransition key={p.id} default="thread-move">
              <div className="project-match" hidden={!matchesProject(p)}>
                <div className="host-row">
                  <button
                    data-current={p.current && !startHere}
                    disabled={!!busy || !!p.unavailable || (p.current && !startHere)}
                    onClick={() => run({ kind: 'open', id: p.id })}
                  >
                    {p.repo ? <GitFork size={16} /> : <Folder size={16} />}
                    <span>
                      <b>{p.repo || p.name}</b>
                      <small data-waiting={!!p.waiting}>
                        {[projectStatus(p), alsoOn(elsewhere(p.repo))].filter(Boolean).join(' · ')}
                      </small>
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
          <OtherComputers
            lists={others}
            live={!!live}
            here={here}
            hereName={name}
            matches={matches}
            busy={!!busy}
            choose={(list, p) => void chooseElsewhere(list, p)}
          />
        </div>
        {!startHere && chatButton}
      </div>
    </Modal>
  );
}
