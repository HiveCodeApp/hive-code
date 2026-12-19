import { accountLabel } from './accountLabel';
import { Dropdown, accountOption } from './Dropdown';
import { startTransition, useEffect, useLayoutEffect, useRef, useState, ViewTransition } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Folder,
  FolderPlus,
  GitFork,
  History,
  MessageSquare,
  Search,
  Sparkles,
} from 'lucide-react';
import type { Account } from '../../../packages/contracts/src/index';
import {
  githubRepository,
  folderName,
  type ProjectChoices,
  type LocalFolder,
  type ProjectSuggestion,
  type ProjectRequest,
} from '../../../packages/contracts/src/projects';
import type { DesktopBridge } from '../../../packages/contracts/src/updates';
import { Modal, useModal } from './Tools';
import { openComputer } from './Computers';
import type { Computers } from '../../../packages/contracts/src/computers';
import { alsoElsewhere, OtherComputers, SavedHeading, useComputerProjects } from './OtherComputers';
import { alsoOn, repoKey, type ComputerProjectList } from '../../../packages/contracts/src/computer-projects';
import './projects.css';

export function ProjectPicker({
  desktop,
  computers,
  accounts,
  selected,
  startHere,
  chat,
  confirmSwitch,
  close,
}: {
  desktop: DesktopBridge;
  computers?: Computers;
  accounts: Account[];
  selected?: string;
  startHere?: () => void;
  chat?: { id: string; blocker?: string };
  confirmSwitch(): boolean;
  close(): void;
}) {
  const modal = useModal(close);
  const [creating, setCreating] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const resultsPane = useRef<HTMLDivElement>(null);
  const available = accounts.filter((a) => a.connected && !a.mismatch);
  const [account, setAccount] = useState(selected ?? available[0]?.id ?? '');
  const [choices, setChoices] = useState<ProjectChoices>();
  const [query, search] = useState('');
  const [opening, setOpening] = useState<'project' | 'clone' | 'folder'>();
  const [readyFolder, setReadyFolder] = useState('');
  useEffect(() => desktop.onFolderReady?.(setReadyFolder), [desktop]);
  const busy = !!opening;
  const [error, fail] = useState('');
  const [revision, refresh] = useState(0);
  const [results, setResults] = useState<{ term: string; rows: LocalFolder[] }>();
  const [suggestion, suggest] = useState<ProjectSuggestion>();
  const [finding, setFinding] = useState(false);
  const requestId = useRef(0);
  const repo = githubRepository(query);
  const term = repo?.split('/')[1] || query.trim();
  const folders = results?.term === term ? results.rows : [];
  const create = !repo && folderName(term) && (!suggestion || creating);
  const selectedAccount = available.find((a) => a.id === account);
  const accountId = selectedAccount?.id;
  const chooseAccount = available.length > 1 || (!accountId && available.length > 0);
  useLayoutEffect(() => {
    if (!account || accountId) return;
    // Losing access invalidates the in-flight answer and recent chats. Let
    // the user choose a replacement before sending anything to another agent.
    requestId.current++;
    if (finding) desktop.cancelSuggestion();
    setFinding(false);
    suggest(undefined);
    setChoices((old) => old && { ...old, recent: [] });
    setAccount('');
  }, [account, accountId, desktop, finding]);
  useEffect(() => {
    if (!desktop.searchFolders) return;
    let active = true;
    const timer = setTimeout(() => {
      desktop
        .searchFolders(term)
        .then((rows) => {
          // The rows already expand with CSS. A document transition here can
          // restore the previous controlled value over the next keystroke.
          if (active) setResults({ term, rows });
        })
        .catch(() => {
          if (active) fail('Folder search unavailable. Use the folder picker instead.');
        });
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [desktop, term]);
  useEffect(
    () => () => {
      requestId.current++;
      desktop.cancelSuggestion?.();
    },
    [desktop],
  );
  async function find() {
    if (finding) {
      requestId.current++;
      desktop.cancelSuggestion();
      setFinding(false);
      return;
    }
    if (!accountId || !term) return;
    fail('');
    suggest(undefined);
    const id = ++requestId.current;
    setFinding(true);
    try {
      const answer = await desktop.suggestProject(query, accountId);
      if (requestId.current !== id) return;
      if (!answer) throw Error();
      startTransition(() => suggest(answer));
    } catch {
      if (requestId.current === id)
        fail('Search unavailable. Check the selected agent or browse folders directly.');
    } finally {
      if (requestId.current === id) setFinding(false);
    }
  }
  useEffect(() => {
    let active = true;
    desktop
      .projects(accountId)
      .then((data) => {
        if (active) setChoices(data);
      })
      .catch(() => {
        if (active) fail('Could not load projects. Close this window and try again.');
      });
    return () => {
      active = false;
    };
  }, [desktop, accountId, revision]);
  async function open(request: ProjectRequest, moveChat?: string) {
    if (busy || finding) return;
    if (
      startHere &&
      ((request.kind === 'saved' && choices?.saved.some((p) => p.id === request.id && p.current)) ||
        (request.kind === 'scratch' && choices?.scratch))
    )
      return modal.dismiss(startHere);
    if (!confirmSwitch()) return;
    setReadyFolder('');
    setOpening(
      request.kind === 'repository' &&
        !choices?.saved.some((p) => p.repo?.toLowerCase() === request.repo.toLowerCase())
        ? 'clone'
        : request.kind === 'folder' || request.kind === 'local'
          ? 'folder'
          : 'project',
    );
    fail('');
    try {
      const message = await desktop.openProject(request, moveChat);
      if (typeof message === 'string') fail(message);
      else if (message?.current) return modal.dismiss(startHere);
      refresh((n) => n + 1);
    } catch {
      fail('Could not open this project. Try again.');
    } finally {
      setOpening(undefined);
    }
  }
  const existing = repo
    ? choices?.saved.find((p) => p.repo?.toLowerCase() === repo.toLowerCase())
    : undefined;
  const needle = (repo || query.trim()).toLowerCase();
  const matches = (text: string) => (!creating || !!term) && text.toLowerCase().includes(needle);
  const saved = choices?.saved ?? [];
  const recent = choices?.recent ?? [];
  const hasSaved = saved.some((p) => matches(p.repo || p.name));
  const hasRecent = recent.some((p) => matches(p.repo));
  const others = (useComputerProjects(computers) ?? []).filter((l) => !l.current);
  const elsewhere = alsoElsewhere(others);
  const here = new Set(saved.flatMap((p) => repoKey(p.repo) ?? []));
  async function openElsewhere(list: ComputerProjectList, project: { id: string }) {
    if (busy || finding || !confirmSwitch()) return;
    setOpening('project');
    fail('');
    try {
      await openComputer(list.id, project.id);
    } catch (error) {
      fail((error as Error).message);
    } finally {
      setOpening(undefined);
    }
  }
  const title = creating ? 'Create project' : startHere ? 'Choose a project' : 'Open project';
  function toggleCreate() {
    if (busy || finding) return;
    const change = () => {
      setCreating(!creating);
      fail('');
      suggest(undefined);
      search('');
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) change();
    else startTransition(change);
  }
  useEffect(() => {
    field.current?.focus();
    resultsPane.current?.scrollTo(0, 0);
  }, [creating]);
  function hint() {
    if (error) return error;
    if (opening === 'folder')
      return readyFolder
        ? 'Found “' + readyFolder + '”. Opening your workspace…'
        : 'Checking folder access… If the folder picker is open, select the folder that contains your project files.';
    if (opening === 'clone')
      return 'Choose a location and sign in if prompted. Large projects may take a few minutes to download.';
    if (busy) return 'Opening project…';
    if (finding) return 'Looking for a match or a name for a new folder…';
    if (repo)
      return existing
        ? 'This project is already saved on this computer.'
        : 'Choose a location. Hive creates a new folder there, downloads the files and opens the project. Sign in to GitHub if prompted.';
    if (query.toLowerCase().includes('github.com/'))
      return 'On GitHub, open the repository, select Code then HTTPS and copy the link here.';
    if (creating) {
      if (chat && !repo && (!term || folderName(term)) && !suggestion)
        return (
          chat.blocker ||
          'Create & open starts fresh. Create & move chat brings the conversation and leaves files in Scratch.'
        );
      if (suggestion) return 'Choose the suggestion below to open it or create the new folder.';
      if (term && !folderName(term))
        return 'Use letters, numbers, spaces, dots, underscores or hyphens. Start with a letter or number.';
      return 'Choose where to create the folder. Hive saves the project and opens a new thread.';
    }
    if (!term) return startHere ? '' : 'Search this computer or paste a GitHub URL to clone a repository.';
    if (!selectedAccount)
      return chooseAccount
        ? 'Choose an account below to ask an agent.'
        : 'Connect an account in Settings → Providers to help find or create a project.';
    return (
      'Ask agent sends your search and candidate names to ' +
      (selectedAccount.provider === 'codex' ? 'Codex' : 'Claude') +
      '. You choose what to open or create.'
    );
  }
  function submit() {
    if (busy || finding) return;
    if (repo && existing?.current && startHere) void modal.dismiss(startHere);
    else if (repo && !existing?.current) void open({ kind: 'repository', repo });
    else if (creating && create) void open({ kind: 'create', name: term });
    else if (!repo && term && folders.length === 1) void open({ kind: 'local', id: folders[0].id });
  }
  const message = hint();
  const chatButton = choices && (!choices.scratch || startHere) && (
    <button
      hidden={creating}
      className="project-scratch"
      data-start={!!startHere}
      disabled={busy || finding}
      onClick={() => open({ kind: 'scratch' })}
    >
      <MessageSquare size={15} />
      {startHere ? 'Start a chat without a project' : 'Return to scratch'}
      <ArrowRight size={15} />
    </button>
  );
  return (
    <Modal
      title={title}
      onEscape={creating && !finding ? toggleCreate : undefined}
      modal={busy ? { ...modal, dismiss: async () => {} } : modal}
      actions={
        <ViewTransition name="project-action">
          <button
            key={String(creating)}
            className={creating ? 'project-back' : 'gold project-add'}
            disabled={busy || finding}
            onClick={toggleCreate}
          >
            {creating ? (
              <>
                <ArrowLeft size={15} />
                Back
              </>
            ) : (
              <>
                <FolderPlus size={16} />
                Create project
              </>
            )}
          </button>
        </ViewTransition>
      }
    >
      <div className="projects" data-creating={creating}>
        {startHere && chatButton}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label>
            <Search size={16} />
            <input
              ref={field}
              aria-label={creating ? 'Project name or GitHub URL' : 'Search or link a GitHub repository'}
              placeholder={creating ? 'Project name or GitHub URL' : 'Search folders or paste a GitHub link'}
              maxLength={256}
              value={query}
              disabled={busy || finding}
              onChange={(e) => {
                search(e.target.value);
                suggest(undefined);
                fail('');
              }}
            />
          </label>
          <div className="project-submit" hidden={!creating}>
            <div>
              <button
                type={creating ? 'submit' : 'button'}
                className="gold"
                disabled={
                  !creating || busy || finding || (!repo && !create) || (!!existing?.current && !startHere)
                }
              >
                {existing ? 'Open' : repo ? 'Clone & open' : 'Create & open'}
              </button>
            </div>
          </div>
        </form>
        <div className="project-options">
          <button type="button" disabled={busy || finding} onClick={() => open({ kind: 'folder' })}>
            <Folder size={15} />
            Open folder
          </button>
          <button
            type="button"
            disabled={busy || (!finding && (!accountId || !term))}
            onClick={find}
            data-tip={
              selectedAccount
                ? 'Send your search and candidate names to ' + accountLabel(selectedAccount)
                : chooseAccount
                  ? 'Choose an account below'
                  : 'Connect an account in Settings → Providers'
            }
          >
            <Sparkles size={15} />
            {finding ? 'Cancel' : 'Ask agent'}
          </button>
        </div>
        <small role={error ? 'alert' : 'status'} className="project-hint" data-blank={!message}>
          <ViewTransition name="project-hint">
            <span key={message}>{message}</span>
          </ViewTransition>
        </small>
        <div
          className="project-results"
          ref={resultsPane}
          data-empty={creating && !hasSaved && !hasRecent && !folders.length && !suggestion && !chooseAccount}
        >
          <ViewTransition name="project-suggestion">
            <div className="project-match" hidden={!suggestion}>
              <div>
                <button
                  disabled={busy || finding || !suggestion}
                  onClick={() => suggestion && open(suggestion.request)}
                >
                  <Sparkles size={16} />
                  <b>{suggestion?.label}</b>
                  <small>Agent suggestion</small>
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          </ViewTransition>
          <div className="project-match" hidden={creating || !repo || !!existing}>
            <div>
              <button
                className="gold"
                aria-label="Clone & open"
                disabled={busy || finding || !repo || !!existing}
                onClick={() => repo && open({ kind: 'repository', repo })}
              >
                <GitFork size={16} />
                <b>{repo}</b>Clone &amp; open
              </button>
            </div>
          </div>
          <SavedHeading name={others.length ? 'This PC' : undefined} hidden={!hasSaved} />
          {saved.map((p) => (
            <ViewTransition key={p.id} default="thread-move">
              <div className="project-match" hidden={!matches(p.repo || p.name)}>
                <div className="host-row">
                  <button
                    disabled={busy || finding || (p.current && !startHere)}
                    onClick={() => open({ kind: 'saved', id: p.id })}
                  >
                    {p.repo ? <GitFork size={16} /> : <Folder size={16} />}
                    <span>
                      <b>{p.repo || p.name}</b>
                      {elsewhere(p.repo).length > 0 && <small>{alsoOn(elsewhere(p.repo))}</small>}
                    </span>
                    {p.current ? <small>Current</small> : <ArrowRight size={15} />}
                  </button>
                </div>
              </div>
            </ViewTransition>
          ))}
          <OtherComputers
            lists={others}
            live
            here={here}
            hereName="This PC"
            matches={matches}
            busy={busy || finding}
            choose={(list, p) => void openElsewhere(list, p)}
          />
          <ViewTransition name="project-folders">
            <div className="project-match" hidden={!folders.length || (!term && !!startHere && !creating)}>
              <div>
                <h3>Folders on this computer</h3>
                {folders.slice(0, term ? 8 : 3).map((folder) => (
                  <button
                    key={folder.id}
                    disabled={busy || finding}
                    onClick={() => open({ kind: 'local', id: folder.id })}
                  >
                    <Folder size={16} />
                    <b>{folder.label}</b>
                    <ArrowRight size={15} />
                  </button>
                ))}
              </div>
            </div>
          </ViewTransition>
          <div className="project-match" hidden={creating || !create}>
            <div>
              <button
                disabled={!create || busy || finding}
                onClick={() => open({ kind: 'create', name: term })}
              >
                <FolderPlus size={16} />
                <b>Create folder “{term}”</b>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
          <div className="project-recent" hidden={!hasRecent && !chooseAccount}>
            <h3>
              <History size={14} />
              Repos from recent chats
            </h3>
            {chooseAccount && (
              <Dropdown
                aria-label="Recent chats account"
                value={accountId ?? ''}
                disabled={busy || finding}
                onChange={(value) => {
                  suggest(undefined);
                  setAccount(value);
                  setChoices((old) => old && { ...old, recent: [] });
                }}
                options={[
                  ...(!accountId ? [{ value: '', label: 'Choose account', disabled: true }] : []),
                  ...available.map(accountOption),
                ]}
              />
            )}
          </div>
          {recent.map((p) => (
            <div key={p.repo} className="project-match" hidden={!matches(p.repo)}>
              <div>
                <button disabled={busy || finding} onClick={() => open({ kind: 'repository', repo: p.repo })}>
                  <GitFork size={16} />
                  <b>{p.repo}</b>
                  <small>
                    {p.chats} {p.chats === 1 ? 'chat' : 'chats'}
                  </small>
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          ))}
          {!creating && !hasRecent && !hasSaved && !folders.length && !repo && !create && !suggestion && (
            <small>
              {!choices
                ? 'Loading projects…'
                : needle
                  ? 'No matches. Browse folders or paste a GitHub repository URL.'
                  : 'No new repositories found in this project’s recent chats.'}
            </small>
          )}
        </div>
        {chat && (
          <button
            className="project-scratch"
            hidden={!creating || !!repo}
            disabled={busy || finding || !create || !!chat.blocker}
            onClick={() => open({ kind: 'create', name: term }, chat.id)}
          >
            <MessageSquare size={15} />
            Create &amp; move chat
            <ArrowRight size={15} />
          </button>
        )}
        {!startHere && chatButton}
      </div>
    </Modal>
  );
}
