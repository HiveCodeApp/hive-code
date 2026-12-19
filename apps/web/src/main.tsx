import { Stages, recapPrompt } from './Stages';
import { ThreadPanel, PanelToggle, WebsitePanel } from './ThreadPanel';
import { PermissionPicker } from './PermissionPicker';
import { KeyRequests } from './Secrets';
import { looksLikeSecret } from '../../../packages/contracts/src/secrets';
import { HostPicker, changeProject, projectStatus } from './HostProjects';
import {
  AccountComputers,
  ComputerSwitcher,
  useComputers,
  computerName,
  openComputer,
  ComputerNotice,
} from './Computers';
import { useChatMoves, usePlacement } from './ChatMoves';
import { hostProjectId } from '../../../packages/contracts/src/host-projects';
import { placementIdentities, startReply } from '../../../packages/contracts/src/placement';
import { ownerOf, moveLabel, placementError, placementProject } from './computerProjects';
import { CopyReader } from './CopyReader';
import { projectDesktop, apiPath, visitProject, tabProject } from './api';
import { alignTeam } from './teamAccounts';
import { accountLabel } from './accountLabel';
import { nextPrompt } from './nextPrompt';
import { DraftTextarea } from './DraftField';
import { Mark } from './Mark';
import { watchSnapshots } from './snapshotStream';
import { historyHeaders, type HistorySnapshot } from '../../../packages/contracts/src/thread-history.ts';
import { accountTarget, draftTarget } from '../../../packages/contracts/src/draft-target.ts';
import {
  draftSlot,
  openDrafts,
  openingDraft,
  type DraftBook,
  type DraftReview,
  type DraftMode,
  type DraftModel,
  type DraftProfile,
} from './draftRecovery';
import { TaskContext, type ContextChoice } from './TaskContext';
import { useCustomizations } from './personal';
import { RuntimeText } from './RuntimeCheck';
import { ReadAloud } from './ReadAloud';
import { restrictedAccess, spellDraft } from '../../../packages/contracts/src/personal.ts';
import { suggestModel, taskKindLabels } from '../../../packages/contracts/src/task-preferences.ts';
import { quotaReset } from '../../../packages/contracts/src/quota-reset.ts';
import { scheduleChoice } from './SchedulePanel';
import { TaskHardware } from './TaskHardware';
import type { ComputeChoice } from '../../../packages/contracts/src/compute.ts';
import { ThreadMenu, useThreadMenu } from './ThreadMenu';
import { readPreference, savePreference } from './browserPreference';
import { useSidebarProjects } from './sidebarProjects';
import { Sidebar, useSidebarLayout } from './Sidebar';
import { Dropdown } from './Dropdown';
import { scratchProject, type ProjectThread } from '../../../packages/contracts/src/projects.ts';
import { RenameThread, ThreadTitle } from './ThreadTitle';
import { ProjectPicker } from './ProjectPicker';
import { TimeDialog, type Schedule } from './TimeDialog';
import { QueueStatus, RemoteStatus, SteerButton, ThreadStatus } from './ThreadStatus';
import { ContextMeter, CompactionNotice } from './ContextMeter';
import { ChatAlerts, ChatNotice } from './ChatNotice';
import {
  busy,
  placeThread,
  threadGroups,
  sidebarRows,
  type SidebarThread,
  type ThreadDrop,
  type ThreadOrder,
} from './threadOrder';
import { ThreadNav, useThreadOrder } from './ThreadNav';
import { latestReviews, threadAgents } from './threadAgents';
import { AgentButton, AgentChat, AgentRow } from './AgentActivity';
import { AgentReplies } from './AgentReplies';
import { ToolActivity } from './ToolActivity';
import { groupAgentSpawns, groupToolActivity, turnActivity, type ToolGroup } from './groupToolActivity';
import { WorkspaceChoice } from './Workspaces';
import {
  memo,
  addTransitionType,
  type ReactNode,
  startTransition,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  ViewTransition,
} from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
  AttachButton,
  AttachmentTray,
  AttachedText,
  useAttachments,
  encodeFiles,
  type DraftFile,
} from './Attachments';
import { AttachmentEditor, type MessageField } from './AttachmentEditor';
import { ChatActivity } from './ChatActivity';
import { ChatMarkdown } from './ChatMarkdown';
import { loadingArt } from '../../shared/updateArt';
import {
  Sun,
  SquareTerminal,
  Pin,
  Sparkles,
  Settings,
  ArrowUp,
  ArrowDown,
  Check,
  ChevronRight,
  Clock3,
  CornerDownRight,
  FolderOpen,
  FileCode2,
  Folder,
  GitBranch,
  GitFork,
  Hourglass,
  Mic,
  Monitor,
  PanelRight,
  Ellipsis,
  LoaderCircle,
  Moon,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { Accounts, AgentIcon, changePanel as changeAccountPanel, names } from './Accounts';
import { DecisionBody, TeamDecisions } from './TeamDecisions';
import { SwarmSetup, SwarmBoard, defaultSwarm } from './Swarm';
import { Picker, rememberedEffort, selectedModel, useModelCatalogs } from './Picker';
import { modelNamesVersion, subscribeModelNames, modelName } from './modelName';
import { ModeIcon, ModePicker, threadMode } from './ChatMode';
import { readDefaultModel } from './DefaultModel';
import { chatTextStyle, readChatText } from './ChatTextSetting';
import { SettingsModal } from './Settings';
import { WorkspaceHealth } from './WorkspaceHealth';
import { ReopenedProject } from './ReopenedProject';
import { updateWait } from './healthReport';
import { Modal, useModal } from './Tools';
import { UsageButton } from './Usage';
import { UpdateButton } from './UpdateButton';
import type { DesktopBridge } from '../../../packages/contracts/src/updates.ts';
import { projectStorageError } from '../../../packages/contracts/src/index.ts';
import type {
  Command,
  ChatMode,
  Provider,
  Snapshot,
  Thread,
  Work,
  Account,
  Reviewer,
} from '../../../packages/contracts/src/index.ts';
import { Machine, MachineList, MachineControl } from './Machine';
import { Changes } from './Changes';
import { Arcade, type ArcadeHandle } from './rush/Arcade';
import { useRhythmImports } from './rush/rhythm/useRhythmImports';
import { useDictation } from './Dictation';
import {
  ariaShortcut,
  formatShortcut,
  reloadShortcuts,
  shortcutStorageKey,
  useShortcutActions,
  useShortcuts,
} from './shortcuts';
import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import './style.css';
import './workspace.css';
import './theme.css';
import './tools.css';
import { installTooltips } from './tooltips';

installTooltips();
const root = document.documentElement;
// A desktop update carries only the thread ID and, for readers in scrollback,
// a one-time offset. Keep normal navigation and reloads on plain thread URLs.
const [threadHash, openingOffset] = location.hash.slice(1).split('@');
const openingThread = openingDraft(threadHash);
if (openingOffset !== undefined) history.replaceState(null, '', '#' + openingThread);
if (window.hiveDesktop?.customTitle) {
  root.classList.add('desktop-frame');
  // Keep the caption out of every drag region, even on the loading screen.
  const caption = document.createElement('div');
  caption.id = 'window-caption';
  document.body.append(caption);
}
function subscribeTerminal(listener: () => void) {
  window.addEventListener('hive-terminal', listener);
  return () => window.removeEventListener('hive-terminal', listener);
}
function shortcutTip(label: string, keys: string[]) {
  return keys.length ? label + ' · ' + formatShortcut(keys) : label;
}
function TerminalButton() {
  const { terminal } = useShortcuts();
  const shown = useSyncExternalStore(subscribeTerminal, () => root.hasAttribute('data-terminal-visible'));
  if (!window.hiveDesktop?.terminal) return null;
  return (
    <button
      className="terminal-button"
      data-tip={shortcutTip(shown ? 'Hide terminal' : 'Show terminal', terminal)}
      aria-pressed={shown}
      aria-label="Terminal"
      aria-keyshortcuts={ariaShortcut(terminal)}
      onClick={() => window.hiveDesktop?.terminal?.()}
    >
      <SquareTerminal size={16} />
    </button>
  );
}
const applyTheme = (dark: boolean) => {
  root.dataset.theme = dark ? 'dark' : 'light';
  root.style.removeProperty('background');
  window.hiveDesktop?.appearance?.(dark);
};
applyTheme(readPreference('hive.theme') !== 'light');
const loading = (
  <main className="hive-loading" role="status" aria-label="Loading Hive">
    <svg viewBox="0 0 340 160" aria-hidden dangerouslySetInnerHTML={{ __html: loadingArt }} />
  </main>
);

function ThemeSwitch({ dark, change }: { dark: boolean; change: (dark: boolean) => void }) {
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <button className="theme-switch" data-tip={label} aria-label={label} onClick={() => change(!dark)}>
      {dark ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}
function SetupBar({ theme }: { theme: React.ReactNode }) {
  return (
    <div className="setup-bar">
      <span>
        <Mark /> Hive
      </span>
      <TerminalButton />
      {theme}
    </div>
  );
}

const providers: Record<Provider, string> = { demo: 'Local demo', codex: 'Codex', claude: 'Claude Code' };
declare global {
  interface Window {
    hiveDesktop?: DesktopBridge;
  }
}
const time = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
}).format;
// Reused history keeps message identity across queue updates and heartbeats.
// Typing should not reformat every date or re-render collapsed activity.
const HistoryRow = memo(function HistoryRow({
  item: m,
  thread,
  provider,
  parent,
  streaming,
  speak,
  dictating,
}: {
  item: Thread['messages'][number] | ToolGroup;
  thread?: string;
  provider: Provider;
  parent: boolean;
  streaming: boolean;
  speak: boolean;
  dictating: boolean;
  modelRevision?: number;
}) {
  if (!('events' in m) && m.role === 'assistant' && !m.text && !streaming) return null;
  return 'events' in m ? (
    <ToolActivity group={m} />
  ) : m.role === 'system' ? (
    <div className="event">{m.text}</div>
  ) : (
    <article className={m.role} data-streaming={streaming || undefined}>
      <div className="by">
        {m.role === 'assistant' ? (
          <>
            {(m.provider ?? provider) === 'demo' ? <Mark /> : <AgentIcon provider={m.provider ?? provider} />}
            {m.verdict && 'Review · '}
            {(parent ? names : providers)[m.provider ?? provider]}
            {parent && !m.verdict && <small>Parent</small>}
          </>
        ) : (
          'You'
        )}
        <small>{time(m.at)}</small>
        {speak && <ReadAloud id={thread + ':' + m.id} text={m.text} disabled={dictating} />}
      </div>
      {m.role === 'user' && m.text === recapPrompt ? (
        <details className="recap-request">
          <summary>Summarize thread and check merge status</summary>
          <p>{m.text}</p>
        </details>
      ) : m.attachments?.length ? (
        <AttachedText text={m.text} files={m.attachments} />
      ) : (
        <ChatMarkdown thread={thread} text={m.text} streaming={streaming} />
      )}
    </article>
  );
});

class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
async function call(path: string, data?: unknown, signal?: AbortSignal, headers?: Record<string, string>) {
  const r = await fetch(
    apiPath('/api/' + path),
    data === undefined
      ? { signal, headers }
      : {
          signal,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
  );
  if (path === 'state' && tabProject !== null && [400, 404, 409, 410].includes(r.status))
    throw new RequestError(r.status, 'Project unavailable');
  const body = await r.json();
  if (!r.ok) throw new RequestError(r.status, body);
  return body;
}
// Crossfade the chat only when entering or leaving the draft. Keep streaming updates live.
function ChatWorkspace({ children, reader }: { children: ReactNode; reader?: ReactNode }) {
  return (
    <ViewTransition update={{ default: 'none', draft: 'chat-change' }}>
      <main className="workspace">{reader ?? children}</main>
    </ViewTransition>
  );
}
function ChatSplit({
  children,
  preview,
  viewing,
  busy,
}: {
  children: ReactNode;
  preview: ReactNode;
  viewing: boolean;
  busy: boolean;
}) {
  return (
    <div className="chat-split">
      <div className={viewing ? 'conversation viewing-agent' : 'conversation'} aria-busy={busy}>
        {children}
      </div>
      {preview}
    </div>
  );
}
function Intro({
  choose,
  suggestionsDisabled,
  demo,
  scratch,
  project,
  switchProject,
  dictating,
}: {
  choose: (s: string) => void;
  suggestionsDisabled: boolean;
  demo: boolean;
  scratch: boolean;
  project: string;
  switchProject?: () => void;
  dictating: boolean;
}) {
  const ideas = demo
    ? ([
        [Check, 'Try an approval', '/approval'],
        [Clock3, 'Simulate a limit', '/quota'],
        [Zap, 'See a streamed reply', 'Hello Hive'],
      ] as const)
    : scratch
      ? ([
          [Search, 'Explain a topic', 'Help me understand '],
          [Zap, 'Brainstorm ideas', 'Brainstorm ideas for '],
          [
            FileCode2,
            'Plan a project',
            'Help me plan a new project. Ask questions first and wait before creating files. My idea is ',
          ],
        ] as const)
      : ([
          [
            Search,
            'Explore code',
            'Explain the structure of this project and where to start. Do not edit anything.',
          ],
          [
            GitBranch,
            'Review changes',
            'Review current changes for correctness and testing gaps. Do not make edits.',
          ],
          [FileCode2, 'Plan a feature', 'Help me make a plan for '],
        ] as const);
  return (
    <section className="intro">
      <div className="flight">
        <svg viewBox="0 0 400 96" aria-hidden>
          <path
            d="M10 68 Q65 18 96 48 C133 87 147 24 114 38 Q80 53 152 64 M248 44 Q304 84 333 40 T391 34"
            stroke="#c4ae7b"
            strokeWidth="1.5"
            strokeDasharray="3 6"
            fill="none"
          />
          <circle cx="10" cy="68" r="4" fill="#f4b73b" />
          <circle cx="391" cy="34" r="4" fill="#f4b73b" />
        </svg>
        <Mark hero />
      </div>
      {scratch ? (
        <h1>What would you like to ask or plan?</h1>
      ) : (
        <h1 aria-label={`What are we building in ${project}?`}>
          What are we building in{' '}
          {switchProject ? (
            <button
              disabled={dictating}
              data-tip={dictating ? 'Finish dictation before switching projects' : 'Switch project'}
              aria-haspopup="dialog"
              onClick={switchProject}
            >
              {project}
            </button>
          ) : (
            <span>{project}</span>
          )}
          ?
        </h1>
      )}
      <div className="suggestions">
        {ideas.map(([Icon, label, value]) => (
          <button key={label} disabled={suggestionsDisabled} onClick={() => choose(value)}>
            <Icon size={15} />
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
const settledPreviewSize = 12;

function ThreadGroup({
  title,
  count,
  searching,
  revealId,
  children,
}: {
  title: 'Working' | 'Settled';
  count: number;
  searching: boolean;
  revealId?: string;
  children: React.ReactNode;
}) {
  const group = title.toLowerCase();
  const key = `hive.${group}.expanded`;
  const [open, setOpen] = useState(() => searching || (readPreference(key) ?? 'true') === 'true');
  const expanded = open || !!revealId;
  const list = useRef<HTMLDivElement>(null);
  const beforeToggle = useRef<Keyframe | null>(null);
  const toggle = () => {
    const el = list.current;
    if (el && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      // Sample the current frame so a second click reverses without a jump.
      beforeToggle.current = {
        height: `${el.getBoundingClientRect().height}px`,
        opacity: getComputedStyle(el).opacity,
      };
    }
    setOpen(!expanded);
    if (!searching) savePreference(key, String(!expanded));
  };
  useLayoutEffect(() => {
    const from = beforeToggle.current;
    beforeToggle.current = null;
    const el = list.current;
    if (!el || !from) return;
    // Animate only manual toggles. Restores already have a shared row transition.
    const to = { height: `${el.getBoundingClientRect().height}px`, opacity: Number(expanded) };
    const animation = el.animate(
      [from, to].map((frame) => ({ ...frame, visibility: 'visible' })),
      {
        duration: 340,
        easing: 'cubic-bezier(0.22, 0.75, 0.25, 1)',
      },
    );
    return () => animation.cancel();
  }, [expanded]);
  useLayoutEffect(() => {
    if (!revealId || !list.current) return;
    setOpen(true);
    const row = list.current.querySelector(`[data-thread-id="${CSS.escape(revealId)}"]`);
    if (!row) return;
    // Show the heading on a restore, but keep deeper drops near the pointer.
    if (title === 'Working' && row === list.current.firstElementChild)
      list.current.closest('nav')?.scrollTo({ top: 0 });
    else row.scrollIntoView({ block: 'nearest' });
  }, [revealId, title]);
  return (
    <>
      <ViewTransition default="thread-heading">
        <h2 className={`${group}-label`} data-thread-group={group}>
          <button
            className="label"
            aria-expanded={expanded}
            aria-controls={`${group}-threads`}
            onClick={toggle}
          >
            <ChevronRight size={14} aria-hidden="true" />
            {title}
            <span>{count}</span>
          </button>
        </h2>
      </ViewTransition>
      <div
        ref={list}
        className="thread-list"
        data-thread-group={group}
        id={`${group}-threads`}
        inert={!expanded}
      >
        {children}
      </div>
    </>
  );
}

function DraftNotice({ reason, done, team }: { reason?: DraftReview; done: () => void; team?: boolean }) {
  const messages = {
    files: 'Attachments were removed on reload. Check the destination and reattach any files before sending.',
    paired: 'This task may already be running. Check both machines before sending again.',
    sent: 'The earlier message was delivered. Check the thread before sending this version as a new message.',
    target: team
      ? 'Team settings changed. Check the recipients before sending.'
      : 'Settings changed. Check the account, workspace and permissions before sending.',
  };
  return (
    <ChatNotice>
      {reason && (
        <div role="status">
          <RuntimeText text={messages[reason]} />
          <button type="button" onClick={done}>
            Review complete
          </button>
        </div>
      )}
    </ChatNotice>
  );
}

function App() {
  const shortcuts = useShortcuts();
  const searchField = useRef<HTMLInputElement>(null);
  const { menu, showMenu, collapsed, toggle: sidebarToggle, reveal } = useSidebarLayout();
  // A model list that loads can give an alias its version: draw every model name again.
  const modelRevision = useSyncExternalStore(subscribeModelNames, modelNamesVersion);
  const [keepHere, setKeepHere] = useState(false);
  const [separateDraft, setSeparateDraft] = useState(false);
  const [worktreeChoice, setWorktreeChoice] = useState<boolean>();
  const [version, setVersion] = useState<string>();
  const [settings, showSettings] = useState<boolean | 'library' | 'extensions' | 'computers'>(false);
  const arcade = useRef<ArcadeHandle>(null);
  const [contextChoice, setContextChoice] = useState<ContextChoice>();
  const [profileRef, setProfileRef] = useState<DraftProfile>();
  const book = useRef<DraftBook>(undefined);
  const [recoveryWarning, warnRecovery] = useState('');
  const [tab] = useState(() => crypto.randomUUID());
  const continuity = useRef<string>(undefined);
  const [replacement, replaceProject] = useState<'same' | 'different'>();
  const [reviews, setReviews] = useState<Record<string, DraftReview>>({});
  const [dark, setDark] = useState(root.dataset.theme === 'dark');
  const [chatText, setChatText] = useState(readChatText);
  const terminalRunning = useSyncExternalStore(subscribeTerminal, () =>
    root.hasAttribute('data-terminal-running'),
  );
  const changeTheme = (value: boolean) => {
    setDark(value);
    applyTheme(value);
    savePreference('hive.theme', value ? 'dark' : 'light');
  };
  const theme = <ThemeSwitch dark={dark} change={changeTheme} />;
  const focus = useRef(openingThread);
  const stream = useRef<ReturnType<typeof watchSnapshots>>(undefined);
  const [snapshot, setSnapshot] = useState<HistorySnapshot>(),
    [failedScope, markFailed] = useState<string>(),
    [locked, lock] = useState(false),
    [snapshotOnline, setOnline] = useState(false),
    [error, fail] = useState('');
  // The command can report a storage failure before its status event. Don't
  // let an older in-flight snapshot re-enable writes on that service.
  const state = useMemo<HistorySnapshot | undefined>(() => {
    if (!snapshot?.service || !failedScope || snapshot.workspaceScope !== failedScope) return snapshot;
    return { ...snapshot, service: { ...snapshot.service, writeFailed: true } };
  }, [snapshot, failedScope]);
  const writeFailed = !!state?.service?.writeFailed;
  const computers = useComputers();
  const placement = usePlacement(computers, keepHere, () => setKeepHere(false));
  const [placing, setPlacing] = useState(false);
  const [placed, setPlaced] = useState<{ computer: string; project: string; thread: string }>();
  const current = computers?.computers.find((c) => c.current);
  const connected = snapshotOnline && (!current || current.phase === 'connected');
  const online = connected && !writeFailed && !replacement;
  const rhythm = useRhythmImports(online && !locked ? state?.threads : undefined);
  const [selected, pick] = useState(openingThread),
    [automatic, setAutomatic] = useState<{ provider: Provider; accountId: string } | null>({
      provider: 'demo',
      accountId: '',
    }),
    [modes, setModes] = useState<Record<string, DraftMode>>({}),
    [manageAccounts, manage] = useState<'list' | 'add'>(),
    [entered, enter] = useState(false),
    [retrying, retry] = useState('');
  const [defaultModel, setDefaultModel] = useState(readDefaultModel),
    [override, setOverride] = useState<DraftModel>(),
    [drafts, setDrafts] = useState<Record<string, string>>({}),
    [details, showDetails] = useState('');
  const [panelThread, setPanelThread] = useState('');
  const panel = panelThread === selected;
  const [previewThread, setPreviewThread] = useState('');
  const browserOpen = useSyncExternalStore(subscribeTerminal, () =>
    root.hasAttribute('data-browser-visible'),
  );
  const previewOpen = !!selected && previewThread === selected && !browserOpen;
  useEffect(() => {
    if (browserOpen) setPreviewThread('');
  }, [browserOpen]);
  const [changes, review] = useState(false);
  const [build, setBuild] = useState<number>();
  const [reviewSlot, setReviewSlot] = useState<string>();
  const [agentChat, showAgent] = useState<string>();
  const [revealReplies, revealAll] = useState(0);
  const [schedule, setSchedule] = useState<Schedule>(),
    [timeOpen, showTime] = useState(false),
    [managing, setManaging] = useState<Thread['schedule']>(),
    [draftPermission, setDraftPermission] = useState<Snapshot['permission']>(),
    [savingPermission, setSavingPermission] = useState(false),
    [search, filter] = useState('');
  const [showAllSettled, setShowAllSettled] = useState(false);
  const loadMore = () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) setShowAllSettled(true);
    else startTransition(() => setShowAllSettled(true));
  };
  const [pending, wait] = useState(false);
  // The command response and the sidebar snapshot can arrive in either order.
  const [moving, setMoving] = useState<{
    id: string;
    settled: boolean;
    order?: ThreadOrder;
    previousActivity?: number;
  }>();
  const movingThread = moving && state?.threads.find((x) => x.id === moving.id);
  const arrived = !!movingThread && !!movingThread.settled === moving?.settled;
  useEffect(() => {
    // An immediate auto-settle can finish a follow-up before this window
    // ever sees its Working snapshot. Release the controls in that case too.
    const progressed =
      moving?.previousActivity !== undefined && movingThread?.activityAt !== moving.previousActivity;
    if (arrived || !movingThread || progressed) setMoving(undefined);
  }, [arrived, movingThread, moving]);
  const { order, save: saveOrder } = useThreadOrder(
    state?.project,
    state?.threads,
    arrived ? moving?.order : undefined,
  );
  const [missingProject, setMissingProject] = useState(false);
  const [copyRow, readCopy] = useState<ProjectThread>();
  /** A row whose chat is opening on another computer. */
  const [opening, setOpening] = useState<string>();
  const sidebar = useSidebarProjects((!!state && !locked) || missingProject);
  const canSwitch = !!projectDesktop?.projects || !!sidebar.host;
  const context = useThreadMenu();
  const [renaming, renameRow] = useState<string>();
  const [writing, setWriting] = useState<string[]>([]);
  const [sidebarError, setSidebarError] = useState('');
  const reportSidebar = (reason: string) => startTransition(() => setSidebarError(reason));
  const restoreRow = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (renaming || !restoreRow.current) return;
    document
      .querySelector<HTMLElement>(`[data-thread-id="${CSS.escape(restoreRow.current)}"] .thread-link`)
      ?.focus({ preventScroll: true });
    restoreRow.current = undefined;
  }, [renaming]);
  const sidebarGroups = useEffectEvent((threads: Thread[]) => threadGroups(threads, order));
  const [projectsOpen, showProjects] = useState<'open' | 'projects'>();
  const settingsModal = useModal(() => showSettings(false));
  // A detached game can request review while the owner is editing a draft.
  // Keep the existing editor mounted and bind the foreground prompt to one
  // exact question. A replacement question needs its own user gesture.
  const [reviewRequest, requestReview] = useState<Thread>();
  const [arcadeRoute, routeFromArcade] = useState<string>();
  const reviewModal = useModal(() => requestReview(undefined));
  const reviewing =
    reviewRequest &&
    state?.threads.some(
      (row) => row.id === reviewRequest.id && row.approval?.id === reviewRequest.approval?.id,
    );
  useLayoutEffect(() => {
    if (reviewRequest && !reviewing) {
      if (reviewModal.dialog.current?.open) void reviewModal.dismiss();
      else requestReview(undefined);
    }
  }, [reviewRequest, reviewing]);
  const timeModal = useModal(() => {
    fail('');
    showTime(false);
    setManaging(undefined);
  });
  const [showJump, setShowJump] = useState(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const box = useRef<MessageField>(null),
    log = useRef<HTMLDivElement>(null),
    scrollingFrom = useRef<number | null>(null),
    follow = useRef(true);
  const followToEnd = useCallback((el: HTMLDivElement) => {
    el.scrollTop = el.scrollHeight;
    // The scroll event is asynchronous. Content can grow again before
    // ResizeObserver runs, making our own jump look like a scroll back.
    scrollingFrom.current = el.scrollTop;
  }, []);
  const measureDock = useCallback(
    (footer: HTMLDivElement | null) => {
      const el = log.current;
      const conversation = el?.parentElement;
      if (!footer || !el || !conversation) return;
      // Reflow can change the message height even when the composer stays the same size.
      const syncLayout = () => {
        conversation.style.setProperty('--composer-height', `${footer.getBoundingClientRect().height}px`);
        if (follow.current) followToEnd(el);
        else if (el.scrollHeight - el.scrollTop - el.clientHeight < 100) {
          follow.current = true;
          setShowJump(false);
        }
      };
      const observer = new ResizeObserver(syncLayout);
      observer.observe(footer, { box: 'border-box' });
      // In narrower chats the notification shares vertical space with the log.
      observer.observe(el, { box: 'border-box' });
      // Resize runs before pending scroll events can mistake reflow for scrolling up.
      window.addEventListener('resize', syncLayout);
      const detachTerminal = subscribeTerminal(syncLayout);
      return () => {
        window.removeEventListener('resize', syncLayout);
        detachTerminal();
        observer.disconnect();
      };
    },
    [followToEnd],
  );
  const initial = useRef(false);
  const observeTimeline = useCallback(
    (timeline: HTMLElement | null) => {
      if (!timeline) return;
      let previous: Element | null = null;
      const motion = window.matchMedia('(prefers-reduced-motion: no-preference)');
      // Follow visible paragraphs, including the final one, instead of scrolling
      // for every server revision while a paragraph is still being written.
      const observer = new ResizeObserver(() => {
        const el = log.current;
        const live = timeline.querySelector('[data-streaming]');
        const growing = previous?.isConnected && (live === previous || !live);
        previous = live;
        if (!el || !follow.current) return;
        if (growing && motion.matches && el.scrollHeight - el.clientHeight - el.scrollTop > 1) {
          scrollingFrom.current = el.scrollTop;
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        } else followToEnd(el);
      });
      observer.observe(timeline);
      return () => observer.disconnect();
    },
    [followToEnd],
  );
  const [choices, setChoices] = useState<Record<string, ComputeChoice>>({});
  const compute = choices[selected];
  const chooseHardware = (choice: ComputeChoice) => setChoices((prev) => ({ ...prev, [selected]: choice }));
  // Bind keystrokes and pasted files to the destination immediately, even while
  // the browser is capturing the outgoing chat for a view transition.
  const [editorThread, editThread] = useState(openingThread);
  const editorDraft = drafts[editorThread] ?? '';
  const draft = drafts[selected] ?? '';
  const hasDraft = !!draft.trim();
  const reviewRequired =
    reviews[selected] ??
    (!selected && !pending && book.current?.awaitingHandoff(draft) ? 'paired' : undefined);
  const reviewComplete = (slot: string) => {
    if (state) book.current?.reviewed(slot, state);
    setReviews((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });
  };
  const attachments = useAttachments(
    editorThread,
    editorDraft,
    box,
    (v) => setDrafts((prev) => ({ ...prev, [editorThread]: v })),
    fail,
  );
  const write = (v: string) => attachments.change(v);
  const latestDraft = useRef({ drafts, selected: editorThread, files: attachments.drafts });
  useLayoutEffect(() => {
    latestDraft.current = { drafts, selected: editorThread, files: attachments.drafts };
  });
  const unchanged = () =>
    latestDraft.current.drafts[selected] === draft &&
    latestDraft.current.files[selected] === attachments.drafts[selected];
  const queueLayout = useEffectEvent((next: Snapshot) => {
    const thread = next.threads.find((x) => x.id === selected);
    const head = thread?.status === 'queued' && thread.queue[0];
    return thread?.queue.length
      ? [
          thread.queue.map((q) => q.id),
          head && thread.reason,
          thread.canSteer,
          thread.waitFor,
          next.service?.update,
          next.service?.writeFailed,
        ]
      : undefined;
  });
  // Another snapshot can arrive after a move is scheduled but before React
  // commits it. Keep both in the same transition so the newer one can't
  // replace the moving cards with their final positions mid-animation.
  const layoutPending = useRef(false);
  useLayoutEffect(() => {
    layoutPending.current = false;
  }, [state]);
  useEffect(() => {
    if (locked || replacement) return;
    const motion = window.matchMedia('(prefers-reduced-motion: no-preference)');
    let previousLayout: string | undefined;
    let prepared: DraftBook | undefined;
    const subscription = watchSnapshots(
      async (signal, cursor) => {
        const next = await call('state', undefined, signal, historyHeaders(cursor, focus.current)).catch(
          (error) => {
            if (
              !signal.aborted &&
              tabProject !== null &&
              error instanceof RequestError &&
              [400, 404, 409, 410].includes(error.status)
            )
              setMissingProject(true);
            throw error;
          },
        );
        signal.throwIfAborted();
        const scope = next.workspaceScope;
        if (book.current && book.current.scope !== scope) {
          // A service can restart on the same port. Never carry receipt IDs
          // into its project or bind old drafts to its accounts and settings.
          if (!sending.current && !Object.values(latestDraft.current.drafts).some((text) => text.trim())) {
            location.reload();
            throw Error('Project changed');
          }
          setSnapshot(undefined);
          setOnline(false);
          const tag = continuity.current;
          const same =
            !!scope && !!tag && (await call('recovery', { scope, keys: [], tab }, signal)).continuity === tag;
          signal.throwIfAborted();
          replaceProject(same ? 'same' : 'different');
          throw Error('Project changed');
        }
        setMissingProject(false);
        if (scope && !book.current && prepared?.scope !== scope)
          prepared = await openDrafts(
            scope,
            async (scope, keys) => {
              const next = await call('recovery', { scope, keys, tab }, signal);
              signal.throwIfAborted();
              continuity.current = next.continuity;
              return next;
            },
            warnRecovery,
            undefined,
            next.hostProjectId,
          );
        return next;
      },
      (next) => {
        // A focused read includes the selected thread even in a large project.
        // Let the reader back into the restored chat while CLI checks run, but
        // never select a default account from an incomplete list.
        const restoring =
          !initial.current &&
          !!window.hiveDesktop &&
          !!openingThread &&
          next.threads.some((x) => x.id === openingThread);
        if (restoring) enter(true);
        if (!next.checkingAccounts && !initial.current) {
          initial.current = true;
          const saved = readPreference('hive.account');
          // A saved profile can be disconnected or removed while Hive is
          // closed. A different subscription must still be an explicit choice.
          const first =
            saved !== undefined &&
            next.accounts.find(
              (a) =>
                a.connected &&
                !a.mismatch &&
                !a.unconfirmed &&
                (saved ? a.id === saved : a.billing !== 'api'),
            );
          if (first) setAutomatic({ provider: first.provider, accountId: first.id });
          else if (saved !== 'demo' && (saved !== null || next.accounts.some((a) => a.connected)))
            setAutomatic(null);
          if (next.accounts.some((a) => a.connected) || saved === 'demo') enter(true);
        }
        if (
          prepared &&
          !book.current &&
          prepared.scope === next.workspaceScope &&
          (!next.checkingAccounts || restoring)
        ) {
          book.current = prepared;
          const saved = prepared.restore(next);
          setDrafts(saved.drafts);
          setModes(saved.modes);
          setChoices(saved.choices);
          if (saved.options) {
            setOverride(saved.options.model);
            setProfileRef(saved.options.profile);
            setContextChoice(saved.options.context);
            setSchedule(saved.options.schedule);
            setDraftPermission(saved.options.permission);
            setWorktreeChoice(saved.options.worktree);
            setSeparateDraft(saved.options.separate);
            // A recovered prompt must never acquire a new automatic destination.
            setKeepHere(true);
          }
          setReviews(saved.reviews);
          if (saved.unconfirmed)
            fail(
              'Delivery unconfirmed. Check the thread before retrying. The same message will reuse its receipt.',
            );
          if (!openingThread && saved.confirmed) {
            editThread(saved.confirmed);
            pick(saved.confirmed);
            history.replaceState(null, '', '#' + saved.confirmed);
          }
        } else if (book.current && !next.checkingAccounts) {
          const changed = book.current.changed(next);
          if (changed.includes('')) setKeepHere(true);
          if (changed.length)
            setReviews((current) => {
              if (changed.every((slot) => current[slot])) return current;
              const next = { ...current };
              for (const slot of changed) next[slot] ??= 'target';
              return next;
            });
        }
        // Animate sidebar moves and changes to waits without freezing streaming text or elapsed time.
        const { working, settled } = sidebarGroups(next.threads);
        const layout = JSON.stringify([
          working.map((x) => [x.id, x.waitFor, x.pinned, x.title]),
          settled.map((x) => [x.id, x.waitFor, x.status, x.goalPaused, x.title]),
          next.threads.flatMap((t) => (t.approval ? [t.approval.id] : [])),
          next.threads.flatMap((t) => (t.secretRequest ? [t.secretRequest.id] : [])),
          queueLayout(next),
          next.checkingAccounts,
          next.sharedTurns,
          next.coordination?.isolate,
          next.coordination?.isolation,
        ]);
        // A queue update can remove the row that owns the open hardware dialog.
        // Check before committing, while the dialog still shields the workspace.
        if (
          motion.matches &&
          previousLayout &&
          (previousLayout !== layout || layoutPending.current) &&
          !next.checkingAccounts &&
          !document.querySelector('dialog[open]')
        ) {
          layoutPending.current = true;
          startTransition(() => setSnapshot(next));
        } else setSnapshot(next.checkingAccounts && !restoring ? undefined : next);
        previousLayout = next.checkingAccounts && !restoring ? undefined : layout;
      },
      (connected) => {
        // Re-enable commands with the recovered snapshot in the same render.
        if (!connected) previousLayout = undefined;
        setOnline(connected);
      },
      () => {
        setSnapshot(undefined);
        lock(true);
      },
    );
    stream.current = subscription;
    return () => {
      stream.current = undefined;
      subscription();
    };
  }, [locked, replacement, tab]);
  useLayoutEffect(() => {
    if (focus.current === selected) return;
    focus.current = selected;
    // A click can race an earlier read, even when switching right back to
    // the same thread. Cancel the in-flight response on each focus change.
    if (state?.history?.focus !== undefined) stream.current?.refresh();
  }, [selected, state?.history?.focus]);
  const t = state?.threads.find((x) => x.id === selected);
  const loadingHistory =
    !!t && (t.historyDeferred || (state?.history?.focus !== undefined && state.history.focus !== selected));
  const timeline = useMemo(
    () => groupToolActivity(t?.messages ?? [], t?.active?.id),
    [t?.messages, t?.active?.id],
  );
  const stages = useMemo(
    () =>
      timeline.filter(
        (item): item is Thread['messages'][number] => !('events' in item) && item.role === 'user',
      ),
    [timeline],
  );
  const groupedTimeline = useMemo(() => groupAgentSpawns(timeline), [timeline]);
  // A create receipt can arrive before the snapshot. Never treat a selected
  // thread that hasn't loaded (or an old bookmark) as a new draft.
  const missingThread = selected && !t ? selected : '';
  const [unavailable, setUnavailable] = useState('');
  useEffect(() => {
    setUnavailable('');
    if (!missingThread || !online) return;
    const timer = window.setTimeout(() => startTransition(() => setUnavailable(missingThread)), 1500);
    return () => window.clearTimeout(timer);
  }, [missingThread, online]);
  const activeThread = t && busy(t) ? t : undefined;
  const stopThread = hasDraft ? undefined : activeThread;
  const stopLabel = stopThread?.peer && stopThread.chatMode !== 'review' ? 'Stop swarm' : 'Stop';
  const lockedMode =
    !!t &&
    (!!activeThread ||
      !!t.schedule ||
      !!t.queue.length ||
      !!t.lastFailed ||
      !['idle', 'stopped', 'sleeping'].includes(t.status));
  const draftMode = lockedMode ? undefined : modes[selected];
  const mode = draftMode?.mode ?? threadMode(t);
  const delegate = (mode === 'swarm' || mode === 'zerg') && !!(draftMode ? draftMode.delegate : t?.delegate);
  const selectedTeam = draftMode ? draftMode.team : t?.reviewers;
  const preference = override ?? defaultModel;
  const { provider, accountId } = preference ?? automatic ?? { provider: 'demo', accountId: '' };
  // A setting change in another window can't grant another destination to
  // text already being composed. Restored drafts also have a pinned override.
  const subscriptionOrder =
    provider !== 'demo' && state?.drainage?.enabled ? state.drainage.order[provider] : undefined;
  const orderKey = JSON.stringify(subscriptionOrder);
  const [emptyOrder, setEmptyOrder] = useState<string>();
  useLayoutEffect(() => {
    if (!drafts[''] && !attachments.drafts['']?.length) setEmptyOrder(orderKey);
  }, [orderKey, drafts[''], attachments.drafts['']]);
  const leadProvider = t?.provider ?? provider;
  const leadId = t ? t.accountId : accountId;
  const claudeIds =
    mode === 'review' && !selectedTeam && leadProvider !== 'demo'
      ? (state?.accounts
          .filter(
            (a) =>
              a.provider === 'claude' &&
              a.connected &&
              !a.mismatch &&
              (leadProvider === 'claude' ? a.id === leadId : a.billing !== 'api'),
          )
          .map((a) => a.id) ?? [])
      : [];
  const { rules, dictionary } = useCustomizations(state, online);
  const profiles = state?.personal?.context ? state.personal.profiles : [];
  const selectedProfile =
    !t && profileRef && profileRef.account === accountId && profileRef.project === state?.project
      ? profiles.find((p) => p.id === profileRef.id && p.revision === profileRef.revision)
      : undefined;
  const chosen = state?.accounts.find(
    (a) => a.connected && !a.mismatch && !a.unconfirmed && a.id === leadId && a.provider === leadProvider,
  );
  const catalogs = useModelCatalogs(
    state?.checkingAccounts ? '' : [...new Set([...claudeIds, ...(chosen ? [chosen.id] : [])])].join(','),
  );
  const currentList = chosen && catalogs[chosen.id];
  const suggestion =
    !t &&
    !profileRef &&
    !preference &&
    mode === 'normal' &&
    !schedule &&
    chosen &&
    !state?.checkingAccounts &&
    currentList &&
    rules
      ? suggestModel(
          draft,
          provider,
          currentList.map((m) => m.id),
          rules,
        )
      : undefined;
  // A specialist's model belongs to that selection only. Keep the manual
  // choice and its effort intact underneath, even if the profile goes stale.
  const profileModel = profileRef?.manual ? undefined : selectedProfile?.preference?.model;
  const model = profileModel ?? preference?.model ?? suggestion?.model ?? '';
  const draftEffort =
    !t && chosen
      ? ((profileModel ? profileRef?.effort : override?.effort) ??
        rememberedEffort(chosen, selectedModel(currentList, model)))
      : undefined;
  const opus = claudeIds.flatMap((id) => {
    const match = catalogs[id]?.find(
      (m) => m.id && /(?:^|[^a-z0-9])opus[ ._-]*5[ ._-]5(?:$|[^a-z0-9])/i.test(m.name + ' ' + m.id),
    );
    return match ? [{ provider: 'claude' as const, accountId: id, model: match.id }] : [];
  })[0];
  const sending = useRef(false);
  const captureDrafts = useEffectEvent(() => {
    if (!state || !book.current || state.workspaceScope !== book.current.scope) return;
    const pref = override ?? defaultModel ?? (automatic ? { ...automatic, model: '' } : undefined);
    // Preserve exactly the choice visible at send time, including a
    // rule suggestion, remembered reasoning effort and the automatic reviewer.
    const selection =
      pref && !profileModel ? { ...pref, model: suggestion?.model ?? pref.model, effort: draftEffort } : pref;
    const draftMode = modes[selected];
    const reviewer =
      draftMode?.mode === 'review' && !draftMode.team && opus
        ? { ...opus, focus: 'Correctness and verification' }
        : undefined;
    void book.current.capture({
      state,
      selected,
      drafts,
      sending: sending.current,
      choices,
      modes: reviewer ? { ...modes, [selected]: { ...draftMode!, team: [reviewer] } } : modes,
      reviews,
      files: attachments.drafts,
      options: {
        model: selection,
        permission: draftPermission,
        profile: profileModel && profileRef ? { ...profileRef, effort: draftEffort } : profileRef,
        context: contextChoice,
        schedule,
        worktree: worktreeChoice,
        isolated: !!state.coordination?.isolation && (worktreeChoice ?? !!state.coordination.isolate),
        separate: separateDraft,
      },
    });
  });
  // Checkpoint edits, not the host heartbeat or each streamed token.
  useLayoutEffect(() => {
    captureDrafts();
  }, [
    state?.workspaceScope,
    // A follow-up may already be in the editor when its first snapshot arrives.
    t?.id,
    drafts,
    choices,
    modes,
    reviews,
    attachments.drafts,
    override,
    defaultModel,
    selected,
    automatic,
    profileRef,
    contextChoice,
    schedule,
    draftPermission,
    worktreeChoice,
    separateDraft,
    profileModel,
    suggestion?.model,
    draftEffort,
    opus?.accountId,
    opus?.model,
  ]);
  function setTeam(team?: Reviewer[], next = mode, decide = delegate) {
    setModes((old) => ({ ...old, [selected]: { mode: next, team, delegate: !!team && decide } }));
  }
  // Background activity can arrive while the lead is still writing.
  const last = t?.messages.findLast((m) => !m.agent);
  const lastAssistant = t?.messages.findLast((m) => !m.agent && m.role === 'assistant');
  const streamingMessage =
    t?.active && t.status === 'running' && last?.role === 'assistant' ? last : undefined;
  // After startup, a newly connected profile must not dismiss setup.
  const showAccounts = !!manageAccounts || !entered;
  const projectUnavailable =
    missingProject ||
    (sidebar.host &&
      tabProject !== null &&
      !sidebar.projects.some((p) => p.current && 'open' in p && p.open));
  const moves = useChatMoves(computers, fail, moveBlocker);
  const blockedByMove = !!t && moves.busy(t.parent ?? t.id);
  const workspaceReady =
    !!state && !state.checkingAccounts && !locked && !replacement && !showAccounts && !projectUnavailable;
  const composerReady =
    workspaceReady &&
    !copyRow &&
    !blockedByMove &&
    editorThread === selected &&
    !loadingHistory &&
    !t?.retired;
  const voiceBlocked =
    !composerReady || !online || pending || savingPermission || !!reviewRequired || !!missingThread;
  type VoiceDraft = { id: string; text: string; files?: DraftFile[] };
  const originalVoiceDraft = useRef<VoiceDraft>(undefined);
  const voiceSubmission = useRef<VoiceDraft>(undefined);
  const appendVoice = (id: string, text: string, sendNow = false) => {
    const transcript = spellDraft(text, dictionary?.entries ?? []);
    const append = (before: string) => [before, transcript].filter(Boolean).join(' ');
    setDrafts((d) => ({ ...d, [id]: append(d[id]) }));
    const original = originalVoiceDraft.current;
    if (sendNow && original?.id === id && transcript.trim())
      voiceSubmission.current = { ...original, text: append(original.text) };
  };
  const {
    busy: dictating,
    toggleDictation,
    sendDictation,
    controls,
    message: voiceMessage,
    dismissMessage: dismissVoice,
    destination,
  } = useDictation({
    shortcuts,
    chatNotices: true,
    draftId: selected,
    hasDraft,
    disabled: !composerReady || pending,
    sendDisabled: voiceBlocked,
    onRequestSend: () => {
      originalVoiceDraft.current = { id: selected, text: draft, files: attachments.drafts[selected] };
    },
    locked: locked || !!replacement,
    onText: appendVoice,
    onSend: (id, text) => appendVoice(id, text, true),
  });
  // Keep an editable transcript on any intervening edit or navigation, even if
  // the user returns to the same thread before the recognizer finishes.
  useLayoutEffect(() => {
    const files = attachments.drafts[selected];
    const matches = (item: VoiceDraft) =>
      item.id === selected && selected === editorThread && item.text === draft && item.files === files;
    if (dictating) {
      if (originalVoiceDraft.current && !matches(originalVoiceDraft.current))
        originalVoiceDraft.current = undefined;
      return;
    }
    originalVoiceDraft.current = undefined;
    // Wait for the combined draft to commit so routing, attachments and recovery
    // all use the same text as a manual send. Never retry a blocked submission.
    const request = voiceSubmission.current;
    voiceSubmission.current = undefined;
    if (
      request &&
      matches(request) &&
      !voiceBlocked &&
      !document.querySelector('dialog[open], [aria-modal="true"]')
    )
      void submit();
  });
  const draftSlots = useMemo(() => Object.keys(drafts).filter((slot) => drafts[slot].trim()), [drafts]);
  const unsent = draftSlots.length > 0;
  const dirty = unsent || pending || dictating || Object.values(attachments.drafts).some((f) => f.length);
  function moveBlocker(id: string): string | undefined {
    if (!online || pending || sending.current) return 'Wait for Hive to reconnect and finish saving.';
    // The menu, a retry and the copy confirmation can each begin a move.
    // A hidden agent's editor can still hold the only copy of a file or text.
    const family = new Set([id]);
    for (const member of family) {
      if (
        draftSlots.includes(member) ||
        draftSlots.includes('team:' + member) ||
        attachments.drafts[member]?.length ||
        reviews[member] ||
        reviews['team:' + member] ||
        (dictating && destination === member)
      )
        return 'Send or clear unsent work in this thread and its team before moving. Find drafts in Settings → General → Workspace health.';
      for (const thread of state?.threads ?? []) if (thread.parent === member) family.add(thread.id);
    }
  }
  const confirmPageChange = () =>
    !dirty ||
    confirm('Switch projects? Copy any unsent work first. Unsaved edits and attachments may be lost.');
  const confirmProject = () => !!window.hiveDesktop?.draftsChanged || confirmPageChange();
  // Retain the last signal while locked, offline, or restoring the editor.
  // A renderer reload must not silently clear the native quit safeguard.
  useLayoutEffect(() => {
    if (state?.workspaceScope && book.current?.scope === state.workspaceScope)
      window.hiveDesktop?.draftsChanged?.(dirty);
  }, [state?.workspaceScope, dirty, drafts, attachments.drafts, dictating]);
  // Follow only after the composer has cleared the accepted draft and the
  // native leave guard has seen the result. Stay put for any newer work.
  useEffect(() => {
    if (!placed) return;
    setPlaced(undefined);
    const target = computers?.computers.find((c) => c.id === placed.computer);
    const explain = () =>
      fail(
        'Chat started on ' +
          (target ? computerName(target) : 'the other computer') +
          '. Open it from the sidebar.',
      );
    if (dirty || !online || editorThread || copyRow || target?.phase !== 'connected') return explain();
    void openComputer(placed.computer, placed.project, placed.thread).catch(explain);
  }, [placed, computers, dirty, online, editorThread, copyRow]);
  const pickerReady = workspaceReady && canSwitch && !dictating;
  const toggleDetails = () => setPanelThread(panel ? '' : selected);
  useShortcutActions(shortcuts, {
    ...(workspaceReady && t && !copyRow && { details: toggleDetails }),
    ...(window.hiveDesktop?.terminal && { terminal: () => window.hiveDesktop?.terminal?.() }),
    ...(pickerReady && { openProject: () => showProjects('open') }),
    ...(workspaceReady && {
      newThread: () => newThread(),
      settings: () => showSettings(true),
      search: () => {
        reveal();
        requestAnimationFrame(() => searchField.current?.select());
      },
    }),
    ...(composerReady && {
      focus: () => {
        showMenu(false);
        box.current?.focus();
      },
    }),
    // Consume the configured send key in the editor even during a move or
    // recovery. A temporarily blocked send must leave the draft untouched.
    send: () => {
      if (composerReady) void submit();
    },
    ...((composerReady || dictating) && { dictate: toggleDictation }),
    ...(dictating && { sendVoice: sendDictation }),
  });
  useLayoutEffect(
    () =>
      window.hiveDesktop?.onOpenProject?.(() => {
        if (pickerReady && !document.querySelector('dialog[open]')) showProjects('open');
      }),
    [pickerReady, showProjects],
  );
  const dictatingHere = dictating && destination === selected;
  const [dismissedPrompt, dismissPrompt] = useState<string>();
  const promptHint =
    t?.status === 'idle' &&
    !t.queue.length &&
    !pending &&
    !dictatingHere &&
    editorThread === t.id &&
    !editorDraft &&
    !attachments.files.length &&
    last?.role === 'assistant' &&
    dismissedPrompt !== last.id
      ? nextPrompt(last.text)
      : undefined;
  const detached = dictating && !dictatingHere;
  const voiceTarget = detached && (
    <div className="voice-target" role="status">
      <span>
        Dictating to{' '}
        {state?.threads.find((thread) => thread.id === destination)?.title ??
          (destination ? 'Original thread' : 'New thread')}
      </span>
      {!showAccounts && (!destination || state?.threads.some((thread) => thread.id === destination)) && (
        <button type="button" onClick={() => navigate(destination)}>
          Return
        </button>
      )}
    </div>
  );
  const recorder = dictating ? (
    <ViewTransition name="thread-dictation" default="thread-move">
      {controls}
    </ViewTransition>
  ) : (
    controls
  );
  const floatingVoice = dictating && (
    <div className="voice-overlay">
      {voiceTarget}
      {recorder}
    </div>
  );
  const viewCopy = (row?: ProjectThread) => {
    showMenu(false);
    showAgent(undefined);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) readCopy(row);
    else
      startTransition(() => {
        addTransitionType('draft');
        readCopy(row);
      });
  };
  const navigate = (id = '', switchingComputer = false) => {
    setReviewSlot(undefined);
    if (copyRow) {
      if (switchingComputer) readCopy(undefined);
      else viewCopy();
    }
    showAgent(undefined);
    editThread(id);
    if (
      !switchingComputer &&
      (!!id !== !!selected || (dictating && id !== selected)) &&
      matchMedia('(prefers-reduced-motion: no-preference)').matches
    ) {
      startTransition(() => {
        addTransitionType('draft');
        pick(id);
      });
    } else pick(id);
    if (!id && !editorThread) box.current?.focus();
    history.replaceState(null, '', id ? '#' + id : location.pathname + location.search);
    showMenu(false);
    showDetails('');
    fail('');
    showTime(false);
    setManaging(undefined);
    retry('');
    follow.current = true;
    setShowJump(false);
  };
  // A retained desktop page keeps its own stream, editor and scroll position.
  // Only acknowledge a chat if it belongs to this loaded project. Otherwise
  // the desktop uses the normal project-open and focused history path.
  const resumeWorkspace = useEffectEvent((event: Event) => {
    const { project, thread, look } = (event as CustomEvent).detail;
    if (!state || locked || replacement || (project && state.hostProjectId !== project)) return;
    if (thread && document.querySelector('dialog[open]')) return;
    event.preventDefault();
    flushSync(() => {
      for (const key of [
        'hive.theme',
        'hive.chatText',
        'hive.runsOn',
        'hive.readAloudVoice',
        'hive.voice.pause',
        shortcutStorageKey,
      ]) {
        // An empty voice means read aloud was turned off, which an untouched page already is.
        if (typeof look[key] !== 'string' || (readPreference(key) ?? '') === look[key]) continue;
        savePreference(key, look[key]);
        if (key === shortcutStorageKey) reloadShortcuts();
        if (key === 'hive.theme') changeTheme(look[key] !== 'light');
        if (key === 'hive.chatText') setChatText(readChatText());
        if (key === 'hive.runsOn') window.dispatchEvent(new Event('hive-preferences'));
        if (key === 'hive.readAloudVoice') window.dispatchEvent(new Event('hive:playback-voice'));
      }
      setOpening(undefined);
      if (thread) {
        enter(true);
        if (thread !== selected || copyRow) navigate(thread, true);
      }
    });
  });
  useEffect(() => {
    if (!window.hiveDesktop) return;
    const resume = (event: Event) => resumeWorkspace(event);
    window.addEventListener('hive-resume', resume);
    return () => window.removeEventListener('hive-resume', resume);
  }, []);
  const reviewComposer = (slot: string) => {
    const team = slot.startsWith('team:');
    navigate(team ? slot.slice(5) : slot);
    if (team) {
      revealAll((n) => n + 1);
      follow.current = false;
    }
    setReviewSlot(slot);
  };
  const restorePosition = useRef<string | undefined>(openingOffset);
  // A pop-out click can arrive over Settings or a schedule editor. Keep the
  // draft intact and open the requested thread when the owner dialog closes.
  useLayoutEffect(() => {
    if (!arcadeRoute || document.querySelector('dialog[open]')) return;
    routeFromArcade(undefined);
    if (!state?.threads.some((row) => row.id === arcadeRoute)) return;
    navigate(arcadeRoute);
    if (arcadeRoute === selected && log.current) {
      const request = log.current.parentElement?.querySelector<HTMLDetailsElement>('details.approval');
      if (request) request.open = true;
      followToEnd(log.current);
    }
  });
  useLayoutEffect(() => {
    if (!editorThread && document.activeElement !== box.current) box.current?.focus();
  }, [editorThread, selected]);
  useLayoutEffect(() => {
    const el = log.current;
    if (!el || loadingHistory) return;
    const offset = restorePosition.current;
    restorePosition.current = undefined;
    if (selected === openingThread && offset && /^\d+$/.test(offset)) {
      el.scrollTop = Number(offset);
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
      setShowJump(!follow.current);
    }
    if (follow.current) followToEnd(el);
  }, [selected, t?.id, loadingHistory, followToEnd, copyRow]);
  useLayoutEffect(() => {
    if (reviewSlot === undefined || loadingHistory || state?.checkingAccounts) return;
    const team = reviewSlot.startsWith('team:');
    const id = team ? reviewSlot.slice(5) : reviewSlot;
    if (id !== editorThread || id !== selected) return;
    const field = team ? log.current?.querySelector<HTMLInputElement>('.review-message input') : box.current;
    field?.focus({ preventScroll: true });
    if (team)
      field?.scrollIntoView({
        block: 'center',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    setReviewSlot(undefined);
  }, [reviewSlot, editorThread, selected, loadingHistory, state?.checkingAccounts]);
  // A response may disappear after SQLite committed the command. Retry the
  // same receipt only for transport errors, never a rejected user decision.
  const uncertain = useRef(new Map<string, string>());
  const send = async (command: Command, files?: DraftFile[], dropOrder?: ThreadOrder) => {
    if (!online || !state || state.checkingAccounts || sending.current) return;
    const slot = draftSlot(command);
    if (
      slot !== undefined &&
      (reviews[slot] || loadingHistory || (slot === '' && book.current?.awaitingHandoff(drafts[slot])))
    )
      return;
    let move: typeof moving;
    if (command.kind === 'settle') move = { ...command, order: dropOrder };
    else if (
      command.kind === 'pin' &&
      command.pinned &&
      state.threads.some((t) => t.id === command.id && t.settled)
    )
      move = { id: command.id, settled: false };
    else if (command.kind === 'send' || command.kind === 'retry' || command.kind === 'resume') {
      const thread = state?.threads.find((x) => x.id === command.id);
      if (thread?.settled) move = { id: command.id, settled: false, previousActivity: thread.activityAt };
    }
    if (move) setMoving(move);
    sending.current = true;
    wait(true);
    fail('');
    const signature = JSON.stringify([command, files?.map((f) => f.id)]);
    let accepted = false;
    try {
      const recovery = book.current;
      const previouslyUnconfirmed = slot !== undefined && recovery?.hasPending(slot, drafts[slot]);
      // A retry with an unresolved local receipt must go back to the same service.
      if (command.kind === 'create' && window.hiveDesktop?.computers?.start) {
        if (!computers || !current || current.id !== moves.here)
          return fail('Wait for Hive to confirm the current computer before sending.');
        if (placement?.missing) return fail('Choose an available computer before sending.');
        if (placement && placement.choice !== moves.here) {
          const explicit = placement.choice !== 'auto';
          const localReceipt = previouslyUnconfirmed || uncertain.current.has(signature);
          if (localReceipt && explicit)
            return fail('Check the earlier delivery on this computer before choosing another.');
          const reason = placementError(placement.list, placement.choice, moves.here, !!files?.length);
          if (reason) return fail(reason);
          // The order contains local account IDs. Applying a different computer's
          // defaults would grant access to subscriptions the owner never selected.
          if (command.drainOrder && explicit)
            return fail('Choose one account before running on another computer.');
          if (!localReceipt && !files?.length && !command.drainOrder) {
            const project = sidebar.projects.filter((p) => p.current);
            if (
              project.length !== 1 ||
              !recovery ||
              !state.workspaceScope ||
              recovery.scope !== state.workspaceScope
            )
              return fail('Could not confirm this project. Reopen it before sending.');
            const origin = placementProject(project[0]);
            if (
              !hostProjectId.safeParse(origin.id).success ||
              (moves.here !== 'local' && state.hostProjectId !== origin.id)
            )
              return fail('The current project changed. Reopen it before sending.');
            const accounts = placementIdentities(
              command,
              state.accounts.filter((a) => a.connected && a.verified && !a.mismatch && !a.unconfirmed),
            );
            if (!accounts) return fail('Choose a verified account for each agent before sending.');
            const destinations = placement.list.computers.flatMap((c) =>
              c.host && c.phase === 'connected' && c.id !== moves.here
                ? [{ computer: c.id, host: c.host }]
                : [],
            );
            const key = crypto.randomUUID();
            const text = drafts[''];
            setPlacing(true);
            try {
              await recovery.preparePlacement(text);
            } catch (error) {
              return fail(error instanceof Error ? error.message : 'Could not save this draft for recovery.');
            }
            if (!unchanged() || book.current !== recovery || latestDraft.current.selected !== '') {
              await recovery.handoff(text, 'rejected');
              return fail('The draft changed. Review it before sending.');
            }
            try {
              const reply = startReply.parse(
                await window.hiveDesktop.computers.start({
                  kind: 'start',
                  key,
                  source: moves.here,
                  scope: state.workspaceScope,
                  permission: state.permission,
                  accounts,
                  destinations,
                  computer: placement.choice,
                  project: origin,
                  command,
                }),
              );
              if (reply.key !== key || (!reply.ok && reply.uncertain)) throw Error();
              if (!reply.ok) {
                await recovery.handoff(text, 'rejected');
                return fail(reply.reason);
              }
              if (!reply.here) {
                if (
                  reply.computer === moves.here ||
                  (explicit && reply.computer !== placement.choice) ||
                  !destinations.some((d) => d.computer === reply.computer)
                )
                  throw Error();
                await recovery.handoff(text, 'delivered');
                return { id: reply.thread, elsewhere: reply };
              }
              if (explicit) throw Error();
              await recovery.handoff(text, 'rejected');
              if (!unchanged() || book.current !== recovery || latestDraft.current.selected !== '')
                return fail('The draft changed. Review it before sending.');
            } catch {
              if (unchanged()) setReviews((prev) => ({ ...prev, '': 'paired' }));
              return fail('Could not confirm delivery. Check both computers before sending again.');
            }
          }
        }
      }
      let payload = command;
      if (files?.length && (command.kind === 'create' || command.kind === 'send')) {
        try {
          payload = { ...command, attachments: await encodeFiles(files) };
        } catch {
          fail('Could not read the attachment. Remove it and attach the file again.');
          return;
        }
      }
      let key: string;
      try {
        key = recovery
          ? await recovery.begin(
              signature,
              slot,
              slot === undefined ? undefined : drafts[slot],
              slot === undefined ? undefined : attachments.drafts[slot],
            )
          : (uncertain.current.get(signature) ?? crypto.randomUUID());
      } catch (error) {
        fail(error instanceof Error ? error.message : 'Could not prepare this message. Try again.');
        return;
      }
      const destination =
        'id' in command ? state.threads.find((thread) => thread.id === command.id) : undefined;
      const target =
        destination && (command.kind === 'configure' || command.kind === 'resume')
          ? accountTarget(destination)
          : slot === undefined && command.kind !== 'steerWaiting' && command.kind !== 'steerQueued'
            ? undefined
            : draftTarget(
                destination,
                state.permission,
                command.kind === 'broadcast' ? new Map(state.threads.map((t) => [t.id, t])) : undefined,
              );
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const id = (await call(
            'command',
            { key, command: payload, scope: state.workspaceScope, target },
            AbortSignal.timeout(45_000),
          )) as string;
          accepted = true;
          if (command.kind === 'create') recovery?.created(id, command, state.permission);
          // A receipt replay can have no effect on the server. If a fast
          // follow-up already settled, waiting for a move would lock the sidebar.
          if (move && previouslyUnconfirmed) {
            setMoving(undefined);
            stream.current?.refresh();
          }
          void recovery?.finish(key, true);
          uncertain.current.delete(signature);
          return { id };
        } catch (e) {
          if (!(
            e instanceof TypeError ||
            e instanceof SyntaxError ||
            (e instanceof DOMException && e.name === 'TimeoutError')
          )) {
            // Authentication failures happen before receipt lookup. A server
            // failure can also leave delivery unknown. Keep the same key.
            if (e instanceof RequestError && (e.status === 409 || e.status === 400 || e.status === 413)) {
              // A malformed changed retry can fail validation before the host
              // even looks up the original receipt. Keep it until a lookup.
              if (e.status === 409 || slot === undefined || !previouslyUnconfirmed) {
                void recovery?.finish(key, false);
                uncertain.current.delete(signature);
              }
              if (slot !== undefined && e.status === 409 && e.message === 'Request ID already used') {
                // The host recorded a different version of this same message.
                // Require review instead of silently enabling a fresh receipt.
                setReviews((current) => ({ ...current, [slot]: 'sent' }));
                return;
              }
            } else if (!recovery) uncertain.current.set(signature, key);
            if (e instanceof RequestError && e.status === 401) {
              setOnline(false);
              setSnapshot(undefined);
              lock(true);
            }
            if (e instanceof RequestError && e.status === 503 && e.message === projectStorageError)
              markFailed(state.workspaceScope);
            fail((e as Error).message);
            return;
          }
          if (!recovery) uncertain.current.set(signature, key);
        }
      }
      fail(
        'Delivery unconfirmed. Check the thread before retrying. Sending the same command again here will reuse its receipt.',
      );
    } finally {
      setPlacing(false);
      if (move && !accepted) setMoving(undefined);
      sending.current = false;
      wait(false);
    }
  };
  if (locked)
    return (
      <main className="lock">
        <SetupBar theme={theme} />
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await call('unlock', new FormData(e.currentTarget).get('access'));
              lock(false);
              fail('');
            } catch {
              fail('Could not unlock. Check your access key.');
            }
          }}
        >
          <Mark />
          <h2>Unlock Hive</h2>
          <p>Enter the access key from your host’s private Hive directory.</p>
          <input autoFocus name="access" type="password" aria-label="Access key" required />
          <button className="gold">
            Unlock workspace <ChevronRight size={16} />
          </button>
          <small>{error}</small>
        </form>
      </main>
    );
  if (replacement)
    return (
      <ReopenedProject
        same={replacement === 'same'}
        drafts={replacement === 'same' ? drafts : undefined}
        pending={pending}
        check={() => replaceProject(undefined)}
        discard={() => book.current?.discard()}
        bar={<SetupBar theme={theme} />}
      />
    );
  if (projectUnavailable)
    return (
      <main className="lock">
        <div>
          <h2>Project unavailable</h2>
          <p>This project is closed or no longer available.</p>
          <button className="gold" onClick={() => confirmPageChange() && visitProject()}>
            Return to workspace
          </button>
          {sidebar.host && (
            <>
              <button onClick={() => showProjects('open')}>Open project</button>
              {projectsOpen && (
                <HostPicker
                  host={sidebar.host}
                  computers={computers}
                  close={() => showProjects(undefined)}
                  refresh={sidebar.refresh}
                  confirmSwitch={confirmPageChange}
                />
              )}
            </>
          )}
        </div>
      </main>
    );
  if (!state) return loading;
  const accounts = state.accounts.filter((a) => a.connected && !a.mismatch && !a.unconfirmed);
  const newThread = () => {
    // Keep the recorder on this project while opening a separate draft.
    if (canSwitch && !dictating) {
      if (pickerReady) showProjects('projects');
      return;
    }
    startHere();
  };
  const startHere = () => {
    // Returning to an unsent draft should preserve its account, manual model,
    // and an explicit choice to ignore model suggestions.
    if (
      drafts['']?.trim() ||
      reviews[''] ||
      profileRef ||
      contextChoice ||
      attachments.preview(drafts[''])?.trim()
    ) {
      navigate();
      return;
    }
    setOverride(undefined);
    if (defaultModel && provider === 'demo')
      setModes((old) => ({ ...old, '': { mode: old['']?.mode ?? 'normal' } }));
    navigate();
  };
  // A draft whose thread is gone must never be sent to a new destination
  // implicitly, merged with an unrelated task, or acquire remote placement.
  const occupied = !!drafts['']?.trim() || !!attachments.drafts['']?.length;
  const destinationBusy =
    occupied || !!schedule || !!reviews[''] || !!book.current?.hasPending('', drafts[''] ?? '');
  const moveDraft = (
    <div className="team-collapse" hidden={!hasDraft} inert={!hasDraft}>
      <div className="draft-move">
        <button
          disabled={destinationBusy || pending || dictating || editorThread !== selected}
          onClick={() => {
            if (!selected || !hasDraft || !attachments.moveToNew()) return;
            setReviews((current) => {
              const next: Record<string, DraftReview> = {
                ...current,
                '': reviewRequired ?? current[''] ?? 'target',
              };
              delete next[selected];
              return next;
            });
            setDrafts((d) => ({ ...d, '': d[selected], [selected]: '' }));
            setKeepHere(true);
            startHere();
          }}
        >
          Move unsent draft to new thread
        </button>
        <div className="team-collapse" hidden={!destinationBusy} inert={!destinationBusy}>
          <small>Finish or clear the draft and schedule in New thread first.</small>
        </div>
      </div>
    </div>
  );
  const live = t ? t.provider !== 'demo' : provider !== 'demo';
  const summarizing = !!t?.separateWorkers && t.active?.teamReports !== undefined;
  const active = live && !summarizing && (!t?.parent || t.swarmWorker) ? t?.active : undefined;
  const restriction = t ? restrictedAccess(t.personal) : selectedProfile?.access;
  const restricted = restriction === 'ask' || restriction === 'read-only';
  const showPermission = !!t && live && !summarizing && (!t.parent || !!t.swarmWorker);
  const threadPermission = restricted ? 'ask' : (active?.permission ?? t?.permission ?? state.permission);
  const newPermission = restricted ? 'ask' : (draftPermission ?? state.permission);
  const changePermission = async (mode: Snapshot['permission']) => {
    if (!t || savingPermission || !online || restricted) return;
    setSavingPermission(true);
    fail('');
    try {
      await call('permission', { mode, thread: t.id, turn: active?.id });
    } catch (error) {
      fail((error as Error).message);
    } finally {
      setSavingPermission(false);
    }
  };
  const needsAccount = (live && !chosen) || (!t && !preference && !automatic);
  const teamMode = mode === 'swarm' || mode === 'zerg';
  const legacyTeam = t?.peer && !t.chatMode && !draftMode;
  const showTeam = !t?.parent && !legacyTeam && (teamMode || mode === 'review') && !lockedMode;
  const lead = {
    provider: t?.provider ?? provider,
    accountId: chosen?.id,
    model: t ? t.model : model || undefined,
  };
  const autoReview = mode === 'review' && !selectedTeam && live;
  const reviewIssue =
    autoReview && !opus
      ? claudeIds.some((id) => !catalogs[id])
        ? 'Looking for Opus 5.5…'
        : 'Opus 5.5 unavailable. Choose a reviewer.'
      : '';
  const reviewers: Reviewer[] = selectedTeam
    ? alignTeam(selectedTeam, lead, profiles)
    : mode === 'review'
      ? [
          {
            ...(live ? (opus ?? { provider: 'claude' as const }) : lead),
            focus: 'Correctness and verification',
          },
        ]
      : defaultSwarm(lead, state.limit);
  const changeMode = (next: ChatMode) => {
    if (t && lockedMode) {
      void send({ kind: 'boost', id: t.id, enabled: next === 'zerg' });
      return;
    }
    fail('');
    if (!t && next !== 'swarm' && next !== 'zerg') setSeparateDraft(false);
    setTeam(teamMode && (next === 'zerg' || next === 'swarm') ? reviewers : undefined, next);
  };
  // The profile and effective model belong to an unsent message even when
  // another conversation is visible. Only its own picker may retarget it.
  function pinNewDraft() {
    if (!destinationBusy && !(dictating && !destination)) return false;
    const choice =
      book.current?.newModel() ??
      override ??
      defaultModel ??
      (automatic
        ? { ...automatic, model: suggestion?.model ?? '', effort: !t ? draftEffort : undefined }
        : undefined);
    if (choice) setOverride(choice);
    else setReviews((value) => ({ ...value, '': value[''] ?? 'target' }));
    return true;
  }
  const rememberAccount = (id: string) => {
    if (!savePreference('hive.account', id))
      fail('Account selected for this window. Hive couldn’t save it for the next launch.');
  };
  const chooseAccount = async (a?: Account, m = '', effort?: string) => {
    if (t) {
      if (a)
        return !!(await send({
          kind: 'configure',
          scheduleRevision:
            t.schedule && (t.accountId !== a.id || t.model !== (m || undefined))
              ? (t.schedule.revision ?? null)
              : undefined,
          id: t.id,
          provider: a.provider,
          accountId: a.id,
          model: m || undefined,
          effort,
        }));
      return;
    }
    if (profileRef && profileModel && profileModel === m && a?.id === accountId) {
      setProfileRef({ ...profileRef, effort });
      return;
    }
    if (profileRef) setProfileRef({ ...profileRef, manual: true, effort: undefined });
    const choice = { provider: a?.provider ?? 'demo', accountId: a?.id ?? '' } as const;
    rememberAccount(a?.id ?? 'demo');
    setAutomatic(choice);
    setOverride({ ...choice, model: m, effort });
    if (a && live && selectedTeam) {
      setTeam(alignTeam(reviewers, choice, profiles));
    }
    if (!!a !== live) {
      setTeam(undefined);
      setSeparateDraft(false);
    }
  };
  const openAccounts = (view: 'list' | 'add' = 'list') => {
    changeAccountPanel(() => {
      manage(view);
      showMenu(false);
    });
  };
  const hold = writeFailed
    ? 'Copy your drafts, check storage, then quit Hive from the tray and reopen it.'
    : pending || !online
      ? 'Waiting for Hive to reconnect or finish saving…'
      : terminalRunning
        ? 'End the terminal session to restart.'
        : settings
          ? 'Close settings to restart.'
          : dictating
            ? 'Finish dictation to restart.'
            : unsent
              ? 'Send or clear unsent drafts to restart. Find them in Settings → General → Workspace health.'
              : '';
  const selectAccount = (a: Account) => {
    // Confirmation can arrive before the host publishes the connected row.
    stream.current?.refresh();
    // Confirming a provider makes it available for future work. Only the
    // draft's own model picker can change where its existing text is sent.
    const pinned = pinNewDraft();
    if (!pinned && !selected && defaultModel && defaultModel.accountId !== a.id) {
      void chooseAccount(a);
      return;
    }
    rememberAccount(a.id);
    if (!pinned) {
      setOverride(undefined);
      if (!selected && provider === 'demo') setTeam(undefined);
    }
    setAutomatic({ provider: a.provider, accountId: a.id });
  };
  const finishAccounts = () => {
    manage(undefined);
    enter(true);
    if (!accounts.length) {
      if (!entered) rememberAccount('demo');
      if (!pinNewDraft()) {
        if (!selected) setTeam(undefined);
        setOverride(undefined);
      }
      setAutomatic({ provider: 'demo', accountId: '' });
    }
  };
  const switchTo = (id: string) => {
    if (!dictating && confirmProject()) void openComputer(id).catch((e) => fail(e.message));
  };
  const connection = (
    <ComputerNotice
      current={current}
      online={connected}
      home={() => switchTo('local')}
      disabled={dictating}
    />
  );
  if (showAccounts)
    return (
      <>
        <SetupBar theme={theme} />
        {floatingVoice}
        <main className="account-screen">
          {computers && (
            <div className="chat-notices account-notices">
              <ChatAlerts inactive={false}>
                {connection}
                <ChatNotice timerKey={error} dismiss={() => fail('')}>
                  {error && <div role="alert">{error}</div>}
                </ChatNotice>
              </ChatAlerts>
            </div>
          )}
          <Accounts
            state={state}
            first={!entered}
            adding={manageAccounts === 'add'}
            selectAccount={selectAccount}
            done={finishAccounts}
            offline={!!computers && !online}
            computer={
              computers &&
              current && (
                <AccountComputers list={computers} current={current} open={switchTo} disabled={dictating} />
              )
            }
          />
        </main>
        <div className="setup-update">
          <UpdateButton hold="Return to the workspace to finish updating." />
        </div>
      </>
    );

  const supportsWorktrees = !!state.coordination?.isolation;
  const isolated = supportsWorktrees && (worktreeChoice ?? !!state.coordination?.isolate);
  const separate = teamMode && (t ? !!t.separateWorkers : live && separateDraft);
  // A per-draft omission must never be silently lost to a handoff, a different
  // mode or a schedule. Keep it with the draft until sent or explicitly reset.
  const localContext = !t && live && !state.scratchWorkspace ? contextChoice : undefined;
  const leadPolicy = selectedProfile ?? t?.personal?.profile;
  const pref = selectedProfile?.preference;
  const specialistIssue =
    !t && profileRef && (!selectedProfile || !live)
      ? 'This specialist changed. Select it again.'
      : !t && profileRef && schedule
        ? 'Specialists need an unscheduled chat.'
        : pref &&
            (pref.accountId !== chosen?.id ||
              (pref.model && (model !== pref.model || !currentList?.some((m) => m.id === model))))
          ? 'Choose the specialist’s account and model.'
          : showTeam &&
              leadPolicy &&
              reviewers.length > (leadPolicy.access === 'read-only' ? 0 : leadPolicy.maxAgents)
            ? 'Reduce the team to this specialist’s delegation limit.'
            : showTeam &&
                (draftMode || !t) &&
                reviewers.some(
                  (r) =>
                    r.profile &&
                    (!live ||
                      (!t && schedule) ||
                      !profiles.some(
                        (p) =>
                          p.id === r.profile?.id &&
                          p.revision === r.profile.revision &&
                          (!p.preference ||
                            (p.preference.accountId === r.accountId &&
                              (!p.preference.model || p.preference.model === r.model))),
                      )),
                )
              ? 'Check the team’s specialists and accounts. Specialists cannot run on a schedule.'
              : '';
  const contextConflict = !!specialistIssue || (!!localContext && (mode !== 'normal' || !!schedule));
  const selectedLabel =
    selectedProfile?.name ??
    profiles.find((p) => p.id === t?.personal?.profile?.id && p.revision === t.personal.profile.revision)
      ?.name;
  const resetContext = () => {
    setContextChoice(undefined);
    setProfileRef(undefined);
  };
  const resetAt =
    t && !needsAccount && chosen?.connected && !chosen.mismatch
      ? quotaReset(t, state.usage, Date.now())
      : undefined;
  const waitingFor = t?.waitFor && state.threads.find((other) => other.id === t.waitFor);
  const teamLead =
    t?.swarmWorker && t.parent ? state.threads.find((lead) => lead.id === t.parent) : undefined;
  const pastAssignment =
    t?.swarmWorker && !(teamLead?.status === 'waiting' && teamLead.reviewBatch?.includes(t.id));
  const resumeButton = t &&
    !activeThread &&
    t.status !== 'idle' &&
    t.status !== 'stopped' &&
    (!t.lastFailed || t.status === 'sleeping' || (!pastAssignment && t.queue.length > 0)) && (
      <button
        className={t.waitFor ? 'gold' : undefined}
        disabled={!online || pending || needsAccount}
        onClick={() => send({ kind: 'resume', id: t.id })}
      >
        {t.waitFor
          ? 'Continue now'
          : !t.lastFailed
            ? 'Resume'
            : t.status === 'sleeping'
              ? 'Wake to review'
              : 'Skip failed turn and run queue'}
      </button>
    );
  const drainOrder =
    !t &&
    !preference &&
    chosen &&
    mode === 'normal' &&
    !schedule &&
    !state.scratchWorkspace &&
    !localContext &&
    !profileRef &&
    !attachments.files.length &&
    emptyOrder === orderKey &&
    subscriptionOrder &&
    subscriptionOrder.length > 1 &&
    subscriptionOrder.includes(chosen.id)
      ? subscriptionOrder
      : undefined;
  const poolLabel = subscriptionOrder
    ?.slice(0, 2)
    .map((id) => accounts.find((a) => a.id === id)?.label)
    .join(' → ');
  const submit = async () => {
    if (
      blockedByMove ||
      editorThread !== selected ||
      missingThread ||
      loadingHistory ||
      t?.retired ||
      contextConflict ||
      reviewRequired
    )
      return;
    if (needsAccount) return openAccounts();
    if (dictatingHere || !hasDraft || pending || savingPermission || !online) return;
    if (showTeam) {
      if (reviewIssue) return fail(reviewIssue);
      if (
        reviewers.some(
          (r) =>
            !r.focus.trim() || r.focus.trim().length > 160 || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(r.focus),
        )
      )
        return fail('Keep each assignment on one line, up to 160 characters.');
      if (
        reviewers.some((r) =>
          live
            ? !accounts.some((a) => !a.mismatch && a.id === r.accountId && a.provider === r.provider)
            : r.provider !== 'demo',
        )
      )
        return fail('Choose a connected account for each agent.');
    }
    if (!t && separate && !isolated)
      return fail('Separate agents need Git worktrees. Check the project before sending.');
    if (!t && schedule && schedule.at <= Date.now()) {
      fail('Choose a time in the future.');
      return showTime(true);
    }
    const settings = {
      chatMode: mode,
      delegate: (showTeam && delegate) || undefined,
      reviewers: showTeam ? reviewers : undefined,
    };
    const result = await send(
      t
        ? {
            kind: 'send',
            id: t.id,
            prompt: draft,
            compute,
            mode: 'queue',
            ...(draftMode || (showTeam && teamMode && !t.workingSwarm) ? settings : {}),
          }
        : {
            kind: 'create',
            permission: newPermission,
            contextChoice: localContext,
            profile: selectedProfile && { id: selectedProfile.id, revision: selectedProfile.revision },
            compute,
            isolated: supportsWorktrees ? isolated : undefined,
            separateWorkers: separate || undefined,
            prompt: draft,
            provider,
            model: model.trim() || undefined,
            effort: draftEffort,
            accountId: chosen?.id,
            drainOrder,
            ...settings,
            ...schedule,
          },
      attachments.files,
    );
    if (result?.elsewhere) setPlaced(result.elsewhere);
    else if (result) rhythm.submitted(draft, result.id);
    if (result && unchanged()) {
      setModes((old) => {
        const next = { ...old };
        delete next[selected];
        return next;
      });
      attachments.sent();
      setChoices((prev) => {
        const next = { ...prev };
        delete next[selected];
        return next;
      });
      // A streamed queue update can arrive before the send response. Preserve
      // anything the user has already started typing for the next message.
      setDrafts((prev) => (prev[selected] === draft ? { ...prev, [selected]: '' } : prev));
      // A follow-up can be queued while reading an earlier reply.
      if (!activeThread) follow.current = true;
      if (!t) {
        setOverride(undefined);
        setKeepHere(false);
        setDraftPermission(undefined);
        setWorktreeChoice(undefined);
        resetContext();
        setSeparateDraft(false);
        setSchedule(undefined);
        if (!result.elsewhere && latestDraft.current.selected === '') navigate(result.id);
      }
    }
  };
  const query = search.toLowerCase();
  const missingFiles = (slot: string) => (reviews[slot] === 'files' ? 'Reattach files' : '');
  const preview = attachments.preview(drafts[''])?.trim() || missingFiles('');
  const includeLocal = !sidebar.filter || sidebar.options.some((p) => p.current && p.id === sidebar.filter);
  const showDraft = includeLocal && !!preview && preview.toLowerCase().includes(query);
  const orphanDrafts = (includeLocal ? Object.keys(drafts) : []).filter(
    (id) =>
      id &&
      !id.startsWith('team:') &&
      (drafts[id].trim() || missingFiles(id)) &&
      !state.threads.some((row) => row.id === id) &&
      (drafts[id].trim() || missingFiles(id)).toLowerCase().includes(query),
  );
  const rows = sidebarRows(
    state.threads,
    { projects: sidebar.options, threads: sidebar.catalog?.threads ?? [] },
    sidebar.filter,
    query,
    Date.now(),
    sidebar.group,
  );
  const { working, settled } = threadGroups(rows, order);
  const settledDrop = arrived && moving?.settled && moving.order ? moving.id : undefined;
  const previewSettled = !search && !showAllSettled && settled.length > settledPreviewSize;
  // A drop after the last preview row must be visible when ThreadGroup scrolls to it.
  if (
    previewSettled &&
    settledDrop &&
    settled.findIndex((row) => row.id === settledDrop) >= settledPreviewSize
  )
    setShowAllSettled(true);
  const visibleSettled = previewSettled ? settled.slice(0, settledPreviewSize) : settled;
  const moveThread = (id: string, drop: ThreadDrop) => {
    const next = placeThread(state.threads, order, id, drop);
    if (!next) return;
    const settled = drop.group === 'settled';
    if (!!state.threads.find((thread) => thread.id === id)?.settled !== settled) {
      // Apply the destination order with the confirming snapshot, never on a failed command.
      void send({ kind: 'settle', id, settled }, undefined, next);
    } else if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      startTransition(() => saveOrder(next));
    } else saveOrder(next);
  };
  const running = state.threads.filter(busy);
  const openMachine = (id: string) => {
    showMenu(false);
    showDetails(id);
  };
  const waitingElsewhere = sidebar.host?.projects.reduce(
    (total, p) => total + (p.current ? 0 : p.waiting),
    0,
  );
  const projectName = state.project.split(/[\\/]/).at(-1);
  const threadProject =
    sidebar.projects.find((p) => p.current)?.name ??
    (projectDesktop && projectName === 'scratch' ? undefined : projectName);
  const projectLabel = projectName === 'scratch' ? 'Scratch' : projectName || 'Project';
  const projectChip = canSwitch ? (
    <button
      className="composer-project"
      aria-label={'Project · ' + projectLabel}
      disabled={dictating}
      data-tip={dictating ? 'Finish dictation before switching projects' : 'Working in ' + state.project}
      onClick={() => showProjects('open')}
    >
      <Folder size={15} />
      <span>{projectLabel}</span>
    </button>
  ) : (
    <span className="composer-project" data-tip={'Working in ' + state.project}>
      <Folder size={15} />
      <span>{projectLabel}</span>
    </span>
  );
  const agents = threadAgents(state.threads);
  // Show an interrupted turn once, with its controls on the resume notice.
  const resume = t?.status === 'queued' && !t.retired && t.queue[0]?.continuation ? t.queue[0] : undefined;
  const queued = t && resume ? t.queue.slice(1) : (t?.queue ?? []);
  const queuedHardware = (thread: Thread, item: Work) =>
    (item.kind === 'chat' || item.kind === 'plan') && (
      <TaskHardware
        queued
        state={state}
        thread={thread}
        prompt={item.prompt}
        displayIntent={item.displayIntent}
        choice={item.compute}
        disabled={!online || pending}
        change={(compute) => void send({ kind: 'setCompute', id: thread.id, item: item.id, compute })}
      />
    );
  const removeQueued = (thread: Thread, item: Work) => (
    <button
      className="queue-remove"
      aria-label="Remove queued message"
      data-tip="Remove queued message"
      disabled={!online || pending}
      onClick={() => send({ kind: 'deleteQueued', id: thread.id, item: item.id })}
    >
      {item === resume ? <Trash2 size={14} /> : <X size={14} />}
    </button>
  );
  const isWorker = (m: (typeof timeline)[number]): m is ToolGroup => 'events' in m && !!m.worker;
  const localWorkers = timeline.filter(isWorker);
  const focusedAgent = localWorkers.find((g) => g.id === agentChat);
  const canCompose = !t?.retired;
  const failedTurn =
    canCompose && !activeThread && t?.lastFailed && ['failed', 'interrupted', 'idle'].includes(t.status)
      ? t
      : undefined;
  // A reviewer has its own thread. Keep the lead and siblings available there
  // unless the reviewer is itself the parent of native agents.
  const parent = (t?.parent && !localWorkers.length && state.threads.find((x) => x.id === t.parent)) || t;
  const workers =
    parent && parent !== t
      ? groupToolActivity(parent.messages, parent.active?.id).filter(isWorker)
      : localWorkers;
  const reviewIds = parent?.children.length ? latestReviews(parent) : [];
  const reviewThreads = state.threads.filter(
    (child) => reviewIds.includes(child.id) || (child === t && t !== parent),
  );
  const hasAgents = workers.length > 0 || reviewThreads.length > 0;
  // Keep the latest Swarm board at dispatch when reports and the lead's
  // summary arrive. Older transcripts may not have a dispatch message.
  const reviewAnchor = t?.children.length
    ? t.messages.findLast(
        (m) =>
          m.role === 'system' &&
          /^(?:Requested (one|\d+) read-only reviews?|Started \d+ swarm agents?)\.$/.test(m.text),
      )
    : undefined;
  // Review mode also records a copy of the verdict directly after dispatch.
  // Only omit that copy when the board displays the same report.
  const afterDispatch = reviewAnchor && t?.messages[t.messages.indexOf(reviewAnchor) + 1];
  const groupedVerdict =
    afterDispatch?.verdict &&
    reviewThreads.length === 1 &&
    afterDispatch.text === reviewThreads[0].reviewResult
      ? afterDispatch
      : undefined;
  const board = t && !t.historyDeferred && (!!t.children.length || !!drafts['team:' + t.id]) && (
    <SwarmBoard
      computers={computers}
      state={state}
      key={t.id}
      reveal={revealReplies}
      thread={t}
      threads={state.threads}
      navigate={navigate}
      send={send}
      pending={pending || !online || loadingHistory || blockedByMove}
      reviewDraft={!!reviews['team:' + t.id]}
      draft={drafts['team:' + t.id] ?? ''}
      write={(text) => setDrafts((prev) => ({ ...prev, ['team:' + t.id]: text }))}
    />
  );
  const machineName = (row?: ProjectThread) => {
    const owner = row?.copy ? ownerOf(computers, row.copy.host) : current;
    return owner ? computerName(owner) : (row?.copy?.computer ?? sidebar.host?.machine ?? state.machine);
  };
  const multiple = (computers?.computers.length ?? 0) > 1 || sidebar.catalog?.threads.some((t) => t.copy);
  const openOther = async (x: ProjectThread) => {
    if (dictating) return;
    const owner = x.copy && ownerOf(computers, x.copy.host);
    if (x.copy && owner?.phase !== 'connected') return viewCopy(x);
    if (!(sidebar.host && !owner ? confirmPageChange() : confirmProject())) return;
    try {
      if (owner) {
        // Mark the row at once. The desktop holds this page on screen until the chat
        // has loaded there, then fades over to it.
        setOpening(x.id);
        await openComputer(owner.id, x.project, x.id).finally(() => {
          setOpening(undefined);
        });
        return;
      }
      if (sidebar.host) {
        const before = latestDraft.current;
        const id = await changeProject({ kind: 'open', id: x.project });
        if (id !== x.project) return reportSidebar('Could not confirm the destination project.');
        const after = latestDraft.current;
        if (
          after.drafts !== before.drafts ||
          after.files !== before.files ||
          after.selected !== before.selected
        )
          return reportSidebar('The draft changed. Review it before switching projects.');
        visitProject(id, x.id);
        return;
      }
      const reason = await projectDesktop!.openProject(
        x.project === scratchProject
          ? { kind: 'scratch', thread: x.id }
          : { kind: 'saved', id: x.project, thread: x.id },
      );
      if (typeof reason === 'string') reportSidebar(reason);
    } catch (e) {
      reportSidebar((e as Error).message);
    }
  };
  const relocate = async (id: string, project: string) => {
    const blocker = moveBlocker(id);
    if (blocker) return reportSidebar(blocker);
    if (!state.threads.some((x) => x.id === id)) return;
    reportSidebar('');
    try {
      const reason = await projectDesktop!.moveThread!(id, project);
      if (reason) return reportSidebar(reason);
      if (focus.current === id) navigate();
      await sidebar.refresh();
    } catch (e) {
      reportSidebar((e as Error).message);
    }
  };
  const generate = async (id: string) => {
    reportSidebar('');
    startTransition(() => setWriting((ids) => [...ids, id]));
    try {
      await call('regenerate-title', { id });
    } catch (e) {
      reportSidebar((e as Error).message);
    } finally {
      startTransition(() => setWriting((ids) => ids.filter((x) => x !== id)));
    }
  };
  const target = context.target;
  const menuThread =
    target && (rows.find((t) => t.id === target.id) ?? (target.id === t?.id ? t : undefined));
  const copyOwner = copyRow?.copy && ownerOf(computers, copyRow.copy.host);
  const threadRow = (x: SidebarThread) => {
    const remote = 'project' in x;
    const progress = moves.progress(x.id);
    const machine = progress ? moveLabel(progress, computers!) : machineName(remote ? x : undefined);
    const name = remote
      ? (x.copy?.projectName ?? sidebar.projects.find((p) => p.id === x.project)?.name)
      : threadProject;
    const tip = remote ? name : state.project;
    const compact = !!x.settled;
    const draggable = !remote;
    const chosen = opening ? x.id === opening : copyRow ? x.id === copyRow.id : !remote && x.id === selected;
    const changing = renaming === x.id && !remote;
    const generating = writing.includes(x.id);
    const editing = !remote && !!(drafts[x.id]?.trim() || drafts['team:' + x.id]?.trim());
    const action = x.settled ? 'Move to Working' : 'Settle thread';
    return (
      <ViewTransition key={x.id} name={`thread-${x.id}`} default="thread-move" share="thread-transfer">
        <div
          className="thread-row"
          data-thread-id={x.id}
          data-remote={remote || undefined}
          data-pinned={x.pinned}
          {...(changing ? {} : context.events(x.id))}
          data-status={x.settled ? 'settled' : 'working'}
        >
          {changing && (
            <RenameThread
              initial={x.title}
              disabled={pending || !online}
              close={() => {
                restoreRow.current = x.id;
                startTransition(() => renameRow(undefined));
              }}
              rename={(title) => send({ kind: 'rename', id: x.id, title })}
            />
          )}
          <button
            inert={changing}
            draggable={draggable}
            aria-keyshortcuts={draggable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
            aria-haspopup="menu"
            className={chosen ? 'thread-link chosen' : 'thread-link'}
            data-tip={compact && name ? tip : undefined}
            aria-current={chosen ? 'page' : undefined}
            onClick={() => (remote ? openOther(x) : navigate(x.id))}
            disabled={remote && dictating}
          >
            {!compact && name && (
              <span className="thread-project" data-tip={tip}>
                <Folder size={13} />
                <span>{name}</span>
              </span>
            )}
            <span className="thread-summary" data-tip={x.title}>
              {generating ? (
                <Sparkles
                  size={14}
                  role="status"
                  aria-label="Writing a new title"
                  className="writing-title"
                />
              ) : x.pinned ? (
                <Pin size={14} role="img" aria-label="Pinned" />
              ) : remote ? (
                <ModeIcon mode={x.chatMode ?? 'normal'} />
              ) : x.parent ? (
                <CornerDownRight size={15} />
              ) : (
                <ModeIcon
                  key={modes[x.id]?.mode ?? threadMode(x)}
                  mode={chosen ? mode : (modes[x.id]?.mode ?? threadMode(x))}
                />
              )}
              <span>{x.title}</span>
            </span>
            {remote ? (
              <RemoteStatus status={x.status} waiting={x.waiting} compact={compact} />
            ) : (
              <ThreadStatus thread={x} />
            )}
            {(!remote || multiple) && !compact && (
              <span className="thread-footer">
                <span className="thread-machine" data-tip={machine}>
                  <Monitor size={13} />
                  <ViewTransition default="thread-heading">
                    <span>{machine}</span>
                  </ViewTransition>
                </span>
                {!remote && !x.parent && x.provider !== 'demo' && (
                  <span className="thread-lead" data-tip={'Lead · ' + names[x.provider]}>
                    <AgentIcon provider={x.provider} />
                  </span>
                )}
                {agents.get(x.id)?.map(({ provider, count }) => {
                  const label = `${count} ${names[provider]} subagent${count === 1 ? '' : 's'}`;
                  return (
                    <span
                      key={provider}
                      className="thread-agent"
                      role="img"
                      aria-label={label}
                      data-tip={label}
                    >
                      <AgentIcon provider={provider} />
                      {count}
                    </span>
                  );
                })}
              </span>
            )}
            {compact ? (
              <span className="settled-draft" aria-hidden={!editing} data-tip="Unsent draft">
                <Pencil size={13} role="img" aria-label="Unsent draft" />
              </span>
            ) : (
              editing && (
                <span className="draft-label">
                  <Pencil size={12} />
                  Editing
                </span>
              )
            )}
            {compact && multiple && (
              <span className="thread-machine compact-computer" data-tip={machine}>
                <Monitor size={12} />
                <ViewTransition default="thread-heading">
                  <span>{machine}</span>
                </ViewTransition>
              </span>
            )}
            {compact && name && (
              <span className="thread-project" data-tip={tip}>
                {name}
              </span>
            )}
          </button>
          {draggable && !changing && (
            <button
              className="thread-settle"
              aria-label={action}
              data-tip={x.settled ? action : undefined}
              hidden={moving?.id === x.id && !arrived}
              disabled={pending || !online || (!!moving && !arrived)}
              onClick={() => void send({ kind: 'settle', id: x.id, settled: !x.settled })}
            >
              {x.settled ? <RotateCcw size={15} /> : <Check size={17} />}
              {!remote && !compact && (
                <span className="hive-tip" role="tooltip">
                  {action}
                </span>
              )}
            </button>
          )}
        </div>
      </ViewTransition>
    );
  };
  return (
    <div className="app" data-browser-project={tabProject ?? undefined} style={chatTextStyle(chatText)}>
      {moves.dialog}
      {target && menuThread && (
        <ThreadMenu
          key={target.opened}
          target={target}
          thread={menuThread}
          destinations={
            moves.busy(target.id) ? [] : moves.destinations.map((c) => ({ id: c.id, name: computerName(c) }))
          }
          continueOn={(to) => moves.prepare({ kind: 'move', thread: target.id, from: moves.here, to })}
          projects={sidebar.projects}
          close={context.close}
          disabled={'project' in menuThread ? dictating : pending || !online}
          send={send}
          rename={() => startTransition(() => renameRow(target.id))}
          generating={writing.includes(target.id)}
          generate={() => generate(target.id)}
          move={(project) => relocate(target.id, project)}
          open={() => {
            if ('project' in menuThread) void openOther(menuThread);
          }}
        />
      )}
      {projectsOpen && sidebar.host && (
        <HostPicker
          host={sidebar.host}
          computers={computers}
          refresh={sidebar.refresh}
          close={() => showProjects(undefined)}
          startHere={projectsOpen === 'projects' ? startHere : undefined}
          confirmSwitch={confirmPageChange}
        />
      )}
      {projectsOpen && projectDesktop && (
        <ProjectPicker
          desktop={projectDesktop}
          computers={computers}
          accounts={accounts}
          selected={chosen?.id}
          startHere={projectsOpen === 'projects' ? startHere : undefined}
          chat={
            projectsOpen === 'open' && state.scratchWorkspace && t && !t.parent && !t.retired
              ? {
                  id: t.id,
                  blocker:
                    activeThread || t.schedule || t.queue.length
                      ? 'Finish or stop pending work and schedules before moving this chat.'
                      : moveBlocker(t.id),
                }
              : undefined
          }
          confirmSwitch={confirmProject}
          close={() => showProjects(undefined)}
        />
      )}
      {menu && <button className="shade" aria-label="Close navigation" onClick={() => showMenu(false)} />}
      <Sidebar menu={menu} collapsed={collapsed} inert={state.checkingAccounts}>
        <div className="brand">
          <Mark />
          Hive
        </div>
        <div className="thread-tools">
          <label className="search">
            <Search size={15} />
            <input
              ref={searchField}
              aria-label="Find a thread"
              aria-keyshortcuts={ariaShortcut(shortcuts.search)}
              data-tip={shortcutTip('Find a thread', shortcuts.search)}
              value={search}
              placeholder="Find a thread"
              onChange={(e) => filter(e.target.value)}
            />
          </label>
          {canSwitch && (
            <button
              aria-label="Projects"
              aria-haspopup="dialog"
              data-tip={dictating ? 'Finish dictation before switching projects' : 'Projects'}
              disabled={dictating}
              onClick={() => showProjects('projects')}
            >
              <Folder size={17} />
            </button>
          )}
          <button
            aria-label="New thread"
            aria-haspopup={canSwitch && !dictating ? 'dialog' : undefined}
            disabled={canSwitch && !workspaceReady}
            aria-keyshortcuts={ariaShortcut(shortcuts.newThread)}
            data-tip={shortcutTip('New thread', shortcuts.newThread)}
            onClick={newThread}
          >
            <Pencil size={16} />
          </button>
        </div>
        {sidebar.options.length > 1 && (
          <ViewTransition default="thread-heading">
            <Dropdown
              aria-label="Filter by project"
              className={'project-filter' + (sidebar.filter ? ' filtered' : '')}
              value={sidebar.filter}
              onChange={sidebar.choose}
              options={[
                {
                  value: '',
                  label: waitingElsewhere
                    ? 'All projects · ' + waitingElsewhere + ' waiting elsewhere'
                    : 'All projects',
                },
                ...sidebar.options.map((p) => {
                  const hostProject = sidebar.host?.projects.find((item) => item.id === p.id);
                  return {
                    value: p.id,
                    label: p.name,
                    description: hostProject && projectStatus(hostProject),
                  };
                }),
              ]}
            />
          </ViewTransition>
        )}
        {sidebarError && (
          <ViewTransition default="thread-heading">
            <div className="sidebar-error" role="alert">
              {sidebarError}
              <button aria-label="Dismiss sidebar error" onClick={() => reportSidebar('')}>
                <X size={14} />
              </button>
            </div>
          </ViewTransition>
        )}
        {/* Open search results independently of the saved sidebar preferences. */}
        <ThreadNav
          key={search ? 'search' : 'all'}
          emptySettled={!settled.length}
          disabled={pending || !online || !!moving}
          move={moveThread}
        >
          <ThreadGroup
            title="Working"
            count={working.length + Number(showDraft) + orphanDrafts.length}
            searching={!!search}
            revealId={arrived && !moving?.settled ? moving?.id : undefined}
          >
            {showDraft && (
              <button
                className={selected ? 'thread-link thread-draft' : 'thread-link thread-draft chosen'}
                aria-current={!selected ? 'page' : undefined}
                onClick={() => navigate()}
              >
                <span className="draft-label">
                  <Pencil size={12} />
                  Editing
                </span>
                <span className="thread-summary">
                  <ModeIcon mode={modes['']?.mode ?? 'normal'} />
                  <span>{preview.slice(0, 120)}</span>
                </span>
              </button>
            )}
            {orphanDrafts.map((id) => (
              <ViewTransition key={id} default="thread-move">
                <button
                  className={'thread-link thread-draft' + (selected === id ? ' chosen' : '')}
                  aria-current={selected === id ? 'page' : undefined}
                  onClick={() => navigate(id)}
                >
                  <span className="draft-label">Unavailable thread</span>
                  <span className="thread-summary">
                    <Pencil size={12} />
                    <span>{drafts[id].trim().slice(0, 120) || missingFiles(id)}</span>
                  </span>
                </button>
              </ViewTransition>
            ))}
            {working.map(threadRow)}
          </ThreadGroup>
          {!!rows.length && (
            <div className="working-drop" aria-hidden="true" data-thread-group="working">
              <span>
                <RotateCcw size={15} /> Move to Working
              </span>
            </div>
          )}
          {!!settled.length && (
            <ThreadGroup title="Settled" count={settled.length} searching={!!search} revealId={settledDrop}>
              {visibleSettled.map(threadRow)}
              {previewSettled && (
                <ViewTransition default="thread-move">
                  <button className="thread-load-more" onClick={loadMore}>
                    Load more
                  </button>
                </ViewTransition>
              )}
            </ThreadGroup>
          )}
          {!rows.length && !showDraft && !orphanDrafts.length && (
            <p>{search ? 'No matching threads.' : 'New conversations will appear here.'}</p>
          )}
        </ThreadNav>
        <div className="sidebar-tools">
          {computers && current ? (
            <ComputerSwitcher
              list={computers}
              current={current}
              disabled={dictating}
              open={switchTo}
              activity={() => openMachine('local')}
              manage={() => showSettings('computers')}
            />
          ) : (
            <MachineControl state={state} online={online} open={openMachine} />
          )}
          <UsageButton
            accounts={accounts}
            chosen={chosen}
            usage={state.usage}
            limits={state.limits}
            manage={openAccounts}
            project={projectName}
          />
          <UpdateButton
            onVersion={setVersion}
            hold={hold}
            onBuild={setBuild}
            waitingFor={writeFailed ? hold : state.service?.update && updateWait[state.service.update]}
            active={state.threads.some((thread) => !!thread.active)}
            readingPosition={() => {
              const el = log.current;
              if (el && !follow.current) return Math.round(el.scrollTop);
            }}
          />
          <button
            className="utility"
            aria-label="Settings"
            aria-keyshortcuts={ariaShortcut(shortcuts.settings)}
            data-tip={shortcutTip('Settings', shortcuts.settings)}
            onClick={() => showSettings(true)}
          >
            <Settings size={17} />
          </button>
        </div>
      </Sidebar>
      <ChatWorkspace
        reader={
          copyRow && (
            <CopyReader
              key={copyRow.id}
              row={copyRow}
              name={machineName(copyRow)}
              actions={
                copyOwner &&
                copyOwner.id !== moves.here && (
                  <div className="computer-actions">
                    {copyOwner.phase === 'connected' && hostProjectId.safeParse(copyRow.project).success && (
                      <button
                        className="gold"
                        disabled={moves.busy(copyRow.id)}
                        onClick={() => {
                          if (confirmProject())
                            void openComputer(copyOwner.id, copyRow.project, copyRow.id).catch((e) =>
                              fail(e.message),
                            );
                        }}
                      >
                        Open on {computerName(copyOwner)}
                      </button>
                    )}
                    {window.hiveDesktop?.computers?.move && (
                      <button
                        disabled={moves.busy(copyRow.id)}
                        onClick={() =>
                          moves.prepare({
                            kind: 'move',
                            thread: copyRow.id,
                            from: copyOwner.id,
                            to: moves.here,
                          })
                        }
                      >
                        Continue here
                      </button>
                    )}
                  </div>
                )
              }
              menu={sidebarToggle}
              close={() => viewCopy()}
              theme={theme}
              notice={
                <>
                  {connection}
                  {moves.notice(copyRow.id)}
                  <ChatNotice timerKey={error} dismiss={() => fail('')}>
                    {error && <div role="alert">{error}</div>}
                  </ChatNotice>
                </>
              }
            >
              {(thread) =>
                groupToolActivity(thread.messages).map((item) => (
                  <HistoryRow
                    key={item.id}
                    item={item}
                    provider={thread.provider}
                    parent={false}
                    streaming={false}
                    speak={false}
                    dictating={false}
                  />
                ))
              }
            </CopyReader>
          )
        }
      >
        <header inert={state.checkingAccounts}>
          {sidebarToggle}
          {canSwitch ? (
            <button
              className="project-picker"
              aria-label="Open project"
              aria-keyshortcuts={ariaShortcut(shortcuts.openProject)}
              disabled={dictating}
              data-tip={
                dictating
                  ? 'Finish dictation before switching projects'
                  : shortcutTip('Open project · ' + state.project, shortcuts.openProject)
              }
              onClick={() => showProjects('open')}
            >
              <FolderOpen size={16} />
              <b>{projectName === 'scratch' ? 'Open project' : projectName}</b>
            </button>
          ) : (
            <>
              <Folder size={16} />
              <b data-tip={state.project}>{projectName}</b>
            </>
          )}
          <ChevronRight size={14} />
          {t ? (
            <ThreadTitle
              key={`title:${t.id}`}
              thread={t}
              disabled={pending || !online}
              rename={(title) => send({ kind: 'rename', id: t.id, title })}
            />
          ) : (
            <span>New thread</span>
          )}
          {t && !t.historyDeferred && parent && hasAgents && (
            <AgentButton
              computers={computers}
              key={`agents:${parent.id}`}
              parent={parent}
              current={focusedAgent?.id ?? t.id}
              workers={workers}
              reviewers={reviewThreads}
              replies={() => {
                if (t !== parent) navigate(parent.id);
                else showAgent(undefined);
                revealAll((n) => n + 1);
                requestAnimationFrame(() => {
                  const el = log.current;
                  if (!el) return;
                  const groups = el.querySelectorAll<HTMLButtonElement>('.agent-disclosure');
                  const target = groups[groups.length - 1];
                  if (!target) return;
                  target.focus({ preventScroll: true });
                  if (el.scrollHeight <= el.clientHeight) return;
                  scrollingFrom.current = null;
                  follow.current = false;
                  target.scrollIntoView({
                    block: 'start',
                    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
                  });
                });
              }}
              open={(id) => {
                if (t !== parent) navigate(parent.id);
                showAgent(id);
              }}
              navigate={(id) => (id === t.id ? showAgent(undefined) : navigate(id))}
            />
          )}
          <button
            style={{ marginLeft: hasAgents ? 0 : 'auto' }}
            disabled={t?.retired}
            aria-label="Project changes"
            data-tip="Project changes"
            onClick={() => review(true)}
          >
            <GitBranch size={16} />
          </button>
          {t && !t.parent && moves.destinations.length > 0 && (
            <ViewTransition default="thread-heading">
              <button
                aria-label="Thread actions"
                data-tip="Thread actions"
                aria-haspopup="menu"
                onClick={(e) => context.header(t.id, e.currentTarget, !e.detail)}
              >
                <Ellipsis size={17} />
              </button>
            </ViewTransition>
          )}
          {t && <PanelToggle open={panel} toggle={toggleDetails} />}
          {(t || browserOpen) && (
            <button
              aria-label="Browser panel"
              data-tip={browserOpen || previewOpen ? 'Close browser panel' : 'Open browser panel'}
              aria-expanded={browserOpen || previewOpen}
              aria-controls={browserOpen ? undefined : 'website-panel'}
              onClick={() => {
                if (browserOpen) return window.hiveDesktop?.closeBrowser?.();
                if (!previewOpen) setPanelThread('');
                setPreviewThread(previewOpen ? '' : selected);
              }}
            >
              <PanelRight size={17} />
            </button>
          )}
          <TerminalButton />
          <Arcade
            ref={arcade}
            draftSong={
              pending || dictating || schedule || reviews[''] || drafts[''] || attachments.drafts['']?.length
                ? undefined
                : (text) => {
                    // The owner opens an editable, local draft. The game cannot
                    // choose an account, submit work or replace an unsent prompt.
                    if (latestDraft.current.drafts[''] || latestDraft.current.files['']?.length) return;
                    setKeepHere(true);
                    setDrafts((old) => (old[''] ? old : { ...old, '': text }));
                    navigate();
                  }
            }
            manage={() => showSettings('extensions')}
            state={state}
            thread={t}
            online={online}
            navigate={(id) => {
              const target = state.threads.find((row) => row.id === id);
              if (!target) return;
              if (target.approval && !reviewRequest && document.querySelector('dialog[open]')) {
                fail('');
                requestReview(target);
              }
              routeFromArcade(id);
            }}
          />
          {theme}
        </header>
        <ChatSplit
          viewing={!!focusedAgent}
          busy={!!loadingHistory}
          preview={
            t && (
              <WebsitePanel
                key={t.id}
                open={previewOpen}
                close={() => setPreviewThread('')}
                disabled={pending || dictating || editorThread !== selected || !!t.retired || summarizing}
                append={(note) => write([draft, note].filter(Boolean).join('\n\n'))}
              />
            )
          }
        >
          <div className="chat-notices">
            <QueueStatus
              thread={t?.retired ? undefined : t}
              resume={
                t && resume
                  ? { hardware: queuedHardware(t, resume), remove: removeQueued(t, resume) }
                  : undefined
              }
              checkingAccounts={state.checkingAccounts}
              paused={
                writeFailed
                  ? 'Hive stopped work because it could not save changes.'
                  : state.service?.update
                    ? 'Hive will start queued work after the update.'
                    : undefined
              }
            />
            <ChatAlerts inactive={!!state.checkingAccounts || loadingHistory || !!focusedAgent}>
              {connection}
              {moves.notice(t?.parent ?? selected)}
              <ChatNotice>
                {(writeFailed || error === projectStorageError) && (
                  <div className="storage-failure" role="alert">
                    <strong>Hive couldn’t save changes. Work has stopped.</strong>
                    Copy your drafts and check disk space and folder permissions.{' '}
                    {window.hiveDesktop
                      ? 'Quit Hive from the tray and reopen it.'
                      : 'Restart the project service and reconnect.'}{' '}
                    Check for partial work before retrying.
                  </div>
                )}
              </ChatNotice>
              <ChatNotice>
                {recoveryWarning && (
                  <div role="alert">
                    <RuntimeText text={recoveryWarning} />
                  </div>
                )}
              </ChatNotice>
              <ChatNotice>
                {looksLikeSecret(editorDraft) && (
                  <div role="status">
                    This looks like a key. Ask the agent to request it privately.{' '}
                    <button onClick={() => write('')}>Clear draft</button>
                  </div>
                )}
              </ChatNotice>
              <ChatNotice
                icon={rhythm.notice?.failed ? undefined : Sparkles}
                timerKey={rhythm.notice?.key}
                dismiss={rhythm.dismiss}
                dismissLabel="Dismiss song notice"
              >
                {rhythm.notice && (
                  <div role={rhythm.notice.failed ? 'alert' : 'status'}>
                    <RuntimeText text={rhythm.notice.text} />
                  </div>
                )}
              </ChatNotice>
              <CompactionNotice key={t?.id} thread={t} />
              <ChatNotice timerKey={error} dismiss={() => fail('')}>
                {error && error !== projectStorageError && !timeOpen && !reviewRequest && (
                  <div role="alert">
                    <RuntimeText text={error} />
                  </div>
                )}
              </ChatNotice>
              <ChatNotice>
                {online && missingThread && unavailable === missingThread && (
                  <div role="alert">
                    <span>This thread is unavailable. Choose another thread or start a new one.</span>
                    {moveDraft}
                  </div>
                )}
              </ChatNotice>
              <DraftNotice
                reason={canCompose ? reviewRequired : undefined}
                done={() => reviewComplete(selected)}
              />
              <DraftNotice
                reason={canCompose && t ? reviews['team:' + selected] : undefined}
                team
                done={() => reviewComplete('team:' + selected)}
              />
              <ChatNotice icon={Hourglass}>
                {canCompose && t?.waitFor && editorThread === selected && (
                  <div role="status" className="thread-wait" key={t.id}>
                    {waitingFor ? (
                      <span>
                        Waiting for
                        <button data-tip="Open thread" onClick={() => navigate(waitingFor.id)}>
                          <RuntimeText text={waitingFor.title} />
                        </button>
                      </span>
                    ) : (
                      <RuntimeText text={t.reason || 'Waiting for another thread'} />
                    )}
                    {resumeButton}
                  </div>
                )}
              </ChatNotice>
              <ChatNotice timerKey={t?.reason && t.id + t.reason} dismissLabel="Dismiss thread notice">
                {canCompose && t?.reason && t.status !== 'queued' && !t.waitFor && (
                  <div role="status">
                    <RuntimeText text={t.reason} />
                  </div>
                )}
              </ChatNotice>
              <ChatNotice timerKey={t?.id} dismissLabel="Dismiss model notice">
                {canCompose &&
                  t?.status === 'failed' &&
                  /model is not supported/i.test(t.messages.at(-1)?.text || '') && (
                    <div role="status">Choose another account or model before retrying.</div>
                  )}
              </ChatNotice>
              <ChatNotice>
                {failedTurn && pastAssignment && ['failed', 'interrupted'].includes(failedTurn.status) && (
                  <div role="status">
                    <span>Team finished. Send the lead a follow-up.</span>
                    <button
                      disabled={!online || pending}
                      onClick={() => void send({ kind: 'stop', id: failedTurn.id })}
                    >
                      {failedTurn.queue.length ? 'Stop and clear queue' : 'Close failed turn'}
                    </button>
                  </div>
                )}
              </ChatNotice>
              <ChatNotice>
                {failedTurn && !pastAssignment && retrying === failedTurn.id && (
                  <div role="status">
                    <span>Check for partial changes before running this message again.</span>
                    <button
                      autoFocus
                      onClick={() => {
                        retry('');
                        retryButton.current?.focus();
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      className="gold"
                      disabled={!online || pending || needsAccount}
                      onClick={() => {
                        retry('');
                        void send({ kind: 'retry', id: failedTurn.id });
                      }}
                    >
                      Retry turn
                    </button>
                  </div>
                )}
              </ChatNotice>
              <ChatNotice>
                {canCompose && contextConflict && (
                  <div role="status">
                    <RuntimeText
                      text={specialistIssue || 'This context choice needs an unscheduled Normal chat.'}
                    />
                    {!selectedLabel && !t && (profileRef || localContext) && (
                      <button type="button" onClick={resetContext}>
                        Use project settings
                      </button>
                    )}
                  </div>
                )}
              </ChatNotice>
              <ChatNotice icon={Sparkles}>
                {suggestion && (
                  <div role="status">
                    <RuntimeText
                      text={taskKindLabels[suggestion.kind] + ' · ' + modelName(suggestion.model)}
                    />
                    <button type="button" onClick={() => setOverride({ provider, accountId, model: '' })}>
                      Use provider default
                    </button>
                  </div>
                )}
              </ChatNotice>
              <ChatNotice
                icon={Mic}
                timerKey={dismissVoice && 'voice'}
                dismiss={dismissVoice}
                dismissLabel="Close voice input"
              >
                {canCompose && voiceMessage}
              </ChatNotice>
            </ChatAlerts>
          </div>
          <ViewTransition default="thread-heading">
            {t && stages.length > 0 && (
              <Stages
                key={t.id}
                items={stages}
                log={log}
                release={() => {
                  scrollingFrom.current = null;
                  follow.current = false;
                }}
                details={() => setPanelThread(t.id)}
              />
            )}
          </ViewTransition>
          <div
            className="log"
            data-queued={!!queued.length || undefined}
            // Keep the current paragraph in place when changing fonts in scrollback.
            style={settings && showJump ? { overflowAnchor: 'auto' } : undefined}
            ref={log}
            onScroll={(e) => {
              const el = e.currentTarget;
              // Intermediate frames of a smooth scroll are still following.
              // Scrolling back up should immediately return control to the reader.
              if (scrollingFrom.current !== null && el.scrollTop >= scrollingFrom.current) {
                scrollingFrom.current = el.scrollTop;
                return;
              }
              scrollingFrom.current = null;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
              setShowJump(!follow.current);
            }}
            onScrollEnd={() => {
              scrollingFrom.current = null;
            }}
          >
            {!t ? (
              <Intro
                demo={provider === 'demo'}
                scratch={!!state.scratchWorkspace}
                project={projectLabel}
                switchProject={canSwitch ? () => showProjects('open') : undefined}
                dictating={dictating}
                suggestionsDisabled={
                  !!selected ||
                  !!editorThread ||
                  !!editorDraft ||
                  !!reviewRequired ||
                  !!attachments.files.length ||
                  pending ||
                  dictatingHere
                }
                choose={(v) => {
                  write(v);
                  box.current?.focus();
                }}
              />
            ) : (
              <section className="timeline" ref={observeTimeline}>
                {t.parent && <button onClick={() => navigate(t.parent)}>← Parent thread</button>}
                {groupedTimeline.map((m) =>
                  Array.isArray(m) ? (
                    <AgentReplies
                      thread={t.id}
                      key={m[0].id}
                      agents={m}
                      reveal={revealReplies}
                      open={showAgent}
                    />
                  ) : m === groupedVerdict ? null : m === reviewAnchor ? (
                    board
                  ) : 'events' in m && m.worker ? (
                    <AgentRow key={m.id} group={m} open={() => showAgent(m.id)} />
                  ) : (
                    <HistoryRow
                      key={m.id}
                      item={m}
                      thread={t.id}
                      provider={t.provider}
                      parent={hasAgents && t === parent}
                      streaming={m === streamingMessage}
                      speak={m === lastAssistant && m !== streamingMessage}
                      dictating={m === lastAssistant && dictating}
                      modelRevision={'events' in m ? modelRevision : undefined}
                    />
                  ),
                )}
                {!reviewAnchor && board}
                <ChatActivity
                  phase={
                    loadingHistory
                      ? 'Loading'
                      : online && t.status === 'running'
                        ? turnActivity(t.messages.at(-1))
                        : undefined
                  }
                />
                {queued.map((q) => (
                  <ViewTransition key={q.id} default="thread-move">
                    <div className="queued-message">
                      <div className="queued-actions" inert={state.checkingAccounts}>
                        <Clock3 size={13} aria-hidden />{' '}
                        {q.continuation
                          ? 'Resuming after update'
                          : q.progress
                            ? 'Goal iteration ' + q.progress.iteration
                            : 'Queued'}
                        {queuedHardware(t, q)}
                        <SteerButton
                          thread={t}
                          item={q}
                          disabled={!online || pending}
                          send={send}
                          explain={fail}
                        />
                        {removeQueued(t, q)}
                      </div>
                      {/* The interrupted request is already in the conversation. */}
                      {!q.continuation && (
                        <div className="queued-text">
                          {q.attachments?.length ? (
                            <AttachedText text={q.prompt} files={q.attachments} />
                          ) : (
                            (q.wake ?? q.prompt)
                          )}
                        </div>
                      )}
                    </div>
                  </ViewTransition>
                ))}
              </section>
            )}
          </div>
          {focusedAgent && (
            <AgentChat
              thread={t?.id}
              key={focusedAgent.id}
              group={focusedAgent}
              back={() => showAgent(undefined)}
            />
          )}
          <div className="bottom" ref={measureDock} inert={state.checkingAccounts || loadingHistory}>
            <button
              className="scroll-to-end"
              hidden={!showJump}
              inert={!showJump}
              data-tip="Scroll to end"
              aria-label="Scroll to end"
              onClick={() => {
                follow.current = true;
                if (log.current) followToEnd(log.current);
                setShowJump(false);
              }}
            >
              <ArrowDown size={16} />
            </button>
            <ViewTransition default="thread-move">{(detached || t?.retired) && floatingVoice}</ViewTransition>
            {t && (
              <KeyRequests
                key={t.id}
                threads={state.threads}
                lead={t.id}
                project={state.project}
                machine={state.machine}
                disabled={!online || pending}
                notify={fail}
              />
            )}
            {t?.approval && (
              <ViewTransition name="command-decision" default="thread-move">
                <details className="approval" key={t.approval.id} open>
                  <summary>
                    <ShieldCheck size={15} /> Decision needed <ChevronRight size={14} />
                  </summary>
                  <DecisionBody thread={t} pending={!online || pending} send={send} />
                </details>
              </ViewTransition>
            )}
            {t && (
              <TeamDecisions
                key={t.id}
                lead={t}
                workers={reviewThreads}
                accounts={state.accounts}
                pending={pending || !online}
                send={send}
              />
            )}
            {t?.retired ? (
              <div className="strip">
                Workspace retired · History only
                <button onClick={newThread}>New thread</button>
                {moveDraft}
              </div>
            ) : (
              // The roster animates its own rows when computers connect or disconnect.
              <ViewTransition default="thread-move" update={{ default: 'thread-move', computers: 'none' }}>
                <div hidden={!showTeam} inert={!showTeam} className="team-collapse">
                  <SwarmSetup
                    computers={computers}
                    profiles={(t ? !t.schedule : !schedule) && !t?.personal?.skip ? profiles : []}
                    manageRoles={state.scratchWorkspace ? undefined : () => showSettings('library')}
                    separate={separate}
                    onSeparate={
                      !t && live && teamMode && isolated
                        ? (value) => {
                            if (value) setWorktreeChoice(true);
                            setSeparateDraft(value);
                          }
                        : undefined
                    }
                    delegate={delegate}
                    onDelegate={(value) => setTeam(reviewers, mode, value)}
                    key={selected + (teamMode ? 'swarm' : mode)}
                    live={live}
                    accounts={accounts}
                    lead={lead}
                    reviewers={reviewers}
                    change={(team) => {
                      fail('');
                      setTeam(team);
                    }}
                    single={mode === 'review'}
                    reviewIssue={reviewIssue}
                    autoReviewer={autoReview && !!opus}
                  />
                </div>
                <div
                  className="composer"
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes('Files')) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    if (e.dataTransfer.files.length) {
                      e.preventDefault();
                      attachments.insert(e.dataTransfer.files);
                    }
                  }}
                >
                  <AttachmentTray files={attachments.files} remove={attachments.remove} />
                  <div
                    className="message-field"
                    onPaste={(e) => {
                      if (e.clipboardData.files.length) {
                        e.preventDefault();
                        attachments.insert(e.clipboardData.files);
                      }
                    }}
                    onKeyDown={attachments.erase}
                  >
                    {attachments.files.length ? (
                      <AttachmentEditor box={box} draft={editorDraft} attachments={attachments} />
                    ) : (
                      <DraftTextarea
                        ref={(el) => {
                          box.current = el;
                        }}
                        rows={2}
                        placeholder={
                          promptHint
                            ? ''
                            : activeThread
                              ? 'Send a follow-up…'
                              : 'Describe a task, ask a question, or dictate…'
                        }
                        aria-describedby={promptHint ? 'next-prompt' : undefined}
                        onKeyDown={(e) => {
                          if (
                            !promptHint ||
                            !last ||
                            e.currentTarget.value ||
                            e.defaultPrevented ||
                            e.nativeEvent.isComposing ||
                            e.shiftKey ||
                            e.ctrlKey ||
                            e.altKey ||
                            e.metaKey
                          )
                            return;
                          if (e.key !== 'Tab' && e.key !== ' ' && e.key !== 'Escape') return;
                          e.preventDefault();
                          dismissPrompt(last.id);
                          if (e.key !== 'Escape') write(promptHint);
                        }}
                        aria-label="Message"
                        aria-keyshortcuts={ariaShortcut(shortcuts.focus)}
                        maxLength={32000}
                        value={editorDraft}
                        onValue={write}
                      />
                    )}
                    <span id="next-prompt">
                      <RuntimeText text={promptHint ? 'Tab or Space · ' + promptHint : ''} />
                    </span>
                  </div>
                  <div className="team-collapse subscription-choice" hidden={!drainOrder} inert={!drainOrder}>
                    <div className="context-conflict" role="status">
                      <RuntimeText
                        text={
                          subscriptionOrder
                            ? 'Subscription order · ' +
                              poolLabel +
                              (subscriptionOrder.length > 2 ? ' +' + (subscriptionOrder.length - 2) : '')
                            : ''
                        }
                      />
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => setOverride({ provider, accountId, model, effort: draftEffort })}
                      >
                        Keep selected account
                      </button>
                    </div>
                  </div>
                  <div className="team-collapse" hidden={!selectedLabel} inert={!selectedLabel}>
                    <div className="context-conflict" role="status">
                      <RuntimeText text={selectedLabel ? 'Specialist · ' + selectedLabel : ''} />
                      {!t && (profileRef || localContext) && (
                        <button type="button" onClick={resetContext}>
                          Use project settings
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="tools">
                    {t?.provider === 'demo' ? (
                      <b>Local demo</b>
                    ) : (
                      <Picker
                        key={selected}
                        current={chosen}
                        checkingAccounts={state.checkingAccounts}
                        list={currentList}
                        draftEffort={draftEffort}
                        needsAccount={needsAccount}
                        model={t ? t.model || '' : model}
                        thread={t}
                        accounts={accounts}
                        choose={chooseAccount}
                        manage={openAccounts}
                      />
                    )}
                    {summarizing && <span className="muted">Read-only summary</span>}
                    {!t?.parent && !dictatingHere && hasDraft && (
                      <TaskHardware
                        key={'hardware:' + selected}
                        state={state}
                        thread={t}
                        prompt={draft}
                        choice={compute}
                        disabled={!online || pending}
                        change={chooseHardware}
                      />
                    )}
                    {!t?.parent && (
                      <ModePicker
                        key={'mode:' + selected}
                        mode={mode}
                        change={changeMode}
                        locked={lockedMode}
                        disabled={!online || pending || (lockedMode && !t?.chatMode && !!t?.peer)}
                      />
                    )}
                    {!t && (
                      <>
                        {live &&
                          !state.scratchWorkspace &&
                          (((mode === 'normal' || !!profiles.length) && !schedule) ||
                            !!localContext ||
                            !!profileRef) && (
                            <TaskContext
                              value={localContext}
                              profiles={schedule ? [] : profiles}
                              profile={selectedProfile}
                              accountId={chosen?.id}
                              models={currentList}
                              team={mode !== 'normal'}
                              select={(p) => {
                                setProfileRef(
                                  p
                                    ? {
                                        id: p.id,
                                        revision: p.revision,
                                        account: accountId,
                                        project: state.project,
                                      }
                                    : undefined,
                                );
                              }}
                              change={setContextChoice}
                              disabled={pending || !online}
                              conflict={contextConflict}
                            />
                          )}
                      </>
                    )}
                    {t && (
                      <ViewTransition default="thread-move">
                        <div className="thread-controls">
                          {t.isolated && (
                            <span
                              className="thread-worktree"
                              data-tip="This thread edits its own Git worktree. Its changes stay separate from the project folder until you integrate them."
                            >
                              <GitFork size={14} />
                              <span>Own worktree</span>
                            </span>
                          )}
                          {t.status === 'sleeping' && !t.waitFor && (
                            <span>{t.wakeAt ? 'Until ' + time(t.wakeAt) : 'Sleeping'}</span>
                          )}
                          {t.schedule && (
                            <button
                              aria-label="Manage schedule"
                              aria-haspopup="dialog"
                              onClick={() => {
                                fail('');
                                setManaging(t.schedule);
                                showTime(true);
                              }}
                            >
                              <Clock3 size={14} />
                              {t.schedule.paused ? 'Schedule paused' : time(t.schedule.at)}
                            </button>
                          )}
                          {!activeThread && (
                            <>
                              {failedTurn && !pastAssignment && (
                                <button
                                  ref={retryButton}
                                  data-tip="Retry"
                                  aria-label="Retry"
                                  aria-expanded={retrying === t.id}
                                  disabled={needsAccount || !online || pending}
                                  onClick={() => retry(retrying === t.id ? '' : t.id)}
                                >
                                  <RefreshCw size={14} />
                                </button>
                              )}
                              {!t.waitFor && resumeButton}
                              {resetAt && (
                                <button
                                  disabled={!online || pending}
                                  onClick={() =>
                                    send({
                                      kind: 'sleepUntilReset',
                                      id: t.id,
                                      item: t.queue[0].id,
                                      at: resetAt,
                                    })
                                  }
                                >
                                  Sleep until reset · {time(resetAt)}
                                </button>
                              )}
                              {t.status === 'blocked' &&
                                !t.parent &&
                                !t.peer &&
                                t.provider !== 'demo' &&
                                !t.queue.some((q) => q.continuation) &&
                                accounts
                                  .filter((a) => a.id !== t.accountId)
                                  .map((a) => (
                                    <button
                                      key={a.id}
                                      disabled={pending || !online}
                                      onClick={() => {
                                        if (
                                          confirm(
                                            (t.schedule
                                              ? 'Send queued and future scheduled prompts and attachments to '
                                              : 'Send queued prompts and attachments to ') +
                                              accountLabel(a) +
                                              ' in a new session using its default model?',
                                          )
                                        )
                                          void send({
                                            kind: 'resume',
                                            scheduleRevision: t.schedule
                                              ? (t.schedule.revision ?? null)
                                              : undefined,
                                            id: t.id,
                                            provider: a.provider,
                                            accountId: a.id,
                                          });
                                      }}
                                    >
                                      Switch to {accountLabel(a)}
                                    </button>
                                  ))}
                            </>
                          )}
                        </div>
                      </ViewTransition>
                    )}
                    {/* A thread shows where its messages run beside the button that sends them. The slot
                        takes the row's spare room, so the name shortens before anything wraps. A new
                        chat picks its project in the row under the composer instead. */}
                    {t && <div className="composer-project-slot">{projectChip}</div>}
                    <div className="end">
                      <ContextMeter thread={t} hidden={dictatingHere} />
                      {t && activeThread && mode === 'persistent' && hasDraft && (
                        <button
                          aria-label="Stop goal"
                          data-tip="Stop goal"
                          onClick={() => void send({ kind: 'stop', id: t.id })}
                        >
                          <Square size={14} />
                        </button>
                      )}
                      {!dictatingHere && <AttachButton insert={attachments.insert} />}
                      {!detached && recorder}
                      {!dictatingHere && (
                        <button
                          key={stopThread ? 'stop' : 'send'}
                          className="submit"
                          aria-busy={(placing && !selected) || undefined}
                          aria-label={
                            placing && !selected ? 'Starting chat' : stopThread ? stopLabel : 'Send'
                          }
                          aria-keyshortcuts={
                            stopThread || (placing && !selected) ? undefined : ariaShortcut(shortcuts.send)
                          }
                          data-tip={
                            writeFailed
                              ? 'Unable to save changes · work stopped'
                              : placing && !selected
                                ? 'Starting chat…'
                                : !connected
                                  ? 'Disconnected · commands paused'
                                  : stopThread
                                    ? stopLabel
                                    : shortcutTip(activeThread ? 'Queue follow-up' : 'Send', shortcuts.send)
                          }
                          disabled={
                            blockedByMove ||
                            editorThread !== selected ||
                            !!missingThread ||
                            loadingHistory ||
                            contextConflict ||
                            (showTeam && !!reviewIssue) ||
                            pending ||
                            !online ||
                            (!stopThread &&
                              (needsAccount || savingPermission || !hasDraft || !!reviewRequired))
                          }
                          onClick={stopThread ? () => send({ kind: 'stop', id: stopThread.id }) : submit}
                        >
                          {stopThread ? (
                            <Square size={15} fill="currentColor" rx={3} />
                          ) : (
                            <span className="send-icon">
                              <ArrowUp size={19} />
                              {placement && !selected && <LoaderCircle className="starting-chat" size={18} />}
                            </span>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <div className="new-thread-options" hidden={!!selected} inert={!!selected}>
                  {/* Where a new chat works: its project, its checkout and its computer. */}
                  <div className="thread-location">
                    {!t && projectChip}
                    {!state.scratchWorkspace && (
                      <WorkspaceChoice
                        available={supportsWorktrees}
                        isolated={isolated}
                        change={(value) => {
                          setWorktreeChoice(value);
                          if (!value) setSeparateDraft(false);
                        }}
                      />
                    )}
                    {placement?.picker(pending)}
                  </div>
                  <PermissionPicker
                    label="New thread mode"
                    showLabel
                    value={newPermission}
                    change={setDraftPermission}
                    disabled={pending}
                    restricted={restricted}
                    readOnly={restriction === 'read-only'}
                  />
                  <button
                    data-tip="Schedule"
                    aria-label="Schedule"
                    className={'schedule-choice' + (schedule ? ' lit' : '')}
                    aria-haspopup="dialog"
                    onClick={() => {
                      fail('');
                      showTime(true);
                    }}
                  >
                    <Clock3 size={15} />
                    {schedule && time(schedule.at)}
                  </button>
                </div>
              </ViewTransition>
            )}
          </div>
        </ChatSplit>
        {t && (
          <ThreadPanel
            key={t.id}
            thread={t}
            open={panel}
            close={() => setPanelThread('')}
            recap={() =>
              void send({ kind: 'send', id: t.id, prompt: recapPrompt, mode: 'queue', compute: 'cpu' })
            }
            recapBlock={
              voiceBlocked ||
              needsAccount ||
              contextConflict ||
              dictating ||
              t.parent ||
              t.retired ||
              mode !== 'normal' ||
              t.waitFor ||
              t.status === 'sleeping' ||
              t.status === 'approval' ||
              t.status === 'blocked' ||
              t.status === 'waiting'
                ? 'Available in a connected, ready Normal chat.'
                : draft || attachments.files.length
                  ? 'Finish your draft before requesting a recap.'
                  : undefined
            }
            review={() => review(true)}
          >
            {showPermission && (
              <PermissionPicker
                label="Thread mode"
                value={threadPermission}
                change={changePermission}
                disabled={!online || savingPermission || pending}
                restricted={restricted}
                readOnly={restriction === 'read-only'}
              />
            )}
          </ThreadPanel>
        )}
      </ChatWorkspace>
      {copyRow && floatingVoice}
      {timeOpen && (!t || managing) && (
        <TimeDialog
          schedule={managing ? scheduleChoice(managing) : t ? undefined : schedule}
          manager={
            t && managing
              ? {
                  current: managing,
                  permission: restricted ? 'ask' : (t.permission ?? state.permission),
                  target: chosen ? accountLabel(chosen) : providers[t.provider],
                  ready: t.status === 'idle' && !t.goalPaused && !needsAccount,
                  change: async (action) => {
                    if (await send({ kind: 'changeSchedule', id: t.id, revision: managing.revision, action }))
                      await timeModal.dismiss();
                  },
                }
              : undefined
          }
          pending={pending || !online}
          error={online ? error : 'Disconnected'}
          modal={timeModal}
          save={async (choice) => {
            if (t && managing) {
              if (
                !choice ||
                !(await send({
                  kind: 'changeSchedule',
                  id: t.id,
                  revision: managing.revision,
                  action: 'edit',
                  ...choice,
                }))
              )
                return;
            }
            await timeModal.dismiss(() => {
              if (!t) setSchedule(choice);
            });
          }}
        />
      )}
      {settings && (
        <SettingsModal
          computers={computers}
          showComputers={settings === 'computers'}
          hostProjects={!!sidebar.host}
          scratch={sidebar.projects.find((p) => p.current)?.id === scratchProject}
          version={version}
          library={settings === 'library'}
          extensions={settings === 'extensions'}
          playGame={(id) => void settingsModal.dismiss(() => arcade.current?.play(id))}
          online={online}
          defaultModel={defaultModel}
          setDefaultModel={(value) => {
            pinNewDraft();
            setDefaultModel(value);
          }}
          health={
            <WorkspaceHealth
              state={state}
              slots={draftSlots}
              local={{ connected, build, sending: pending, dictating, terminal: terminalRunning }}
              review={(slot) => void settingsModal.dismiss(() => reviewComposer(slot))}
              read={(slot) => drafts[slot] ?? ''}
              discard={(slot) => {
                if (!slot.startsWith('team:') || state.threads.some((thread) => thread.id === slot.slice(5)))
                  return;
                setDrafts((current) => ({ ...current, [slot]: '' }));
                reviewComplete(slot);
              }}
            />
          }
          machines={
            <MachineList
              state={state}
              online={online}
              open={(id) => void settingsModal.dismiss(() => openMachine(id))}
            />
          }
          state={state}
          modal={settingsModal}
          selectAccount={selectAccount}
          dark={dark}
          theme={changeTheme}
          chatText={chatText}
          setChatText={setChatText}
          permission={(mode) => call('permission', mode)}
          autoTitles={(enabled) => call('auto-titles', enabled)}
          saveDrainage={(value) => call('account-drainage', value)}
          saveAutoSettle={(value) => call('auto-settle', value)}
          saveDefaults={(values) => call('coordination', values)}
        />
      )}
      {reviewRequest && (
        <Modal title="Decision needed" modal={reviewModal}>
          <div className="approval">
            <b>{reviewRequest.title}</b>
            <DecisionBody
              thread={reviewRequest}
              pending={!reviewing || !online || pending || state.checkingAccounts}
              send={send}
            />
            {error && <p role="alert">{error}</p>}
          </div>
        </Modal>
      )}
      {changes && (
        <Changes
          key={selected}
          threads={state.threads}
          thread={t?.parent || t?.id}
          navigate={navigate}
          workspace={t?.isolated ? (t.separateWorkers ? t.id : t.parent || t.id) : undefined}
          close={() => review(false)}
        />
      )}
      {details && (
        <Machine
          id={details}
          online={online}
          testEncoders={() => void call('encoder', {}).catch((e) => fail(e.message))}
          refresh={() =>
            void call('inventory', {}).catch(() =>
              fail('Could not refresh hardware. Reconnect and try again.'),
            )
          }
          state={state}
          running={running}
          saveConcurrency={(limit, shared) => call('concurrency', { limit, shared })}
          close={() => showDetails('')}
          open={navigate}
          stop={() => {
            if (confirm('Stop all active work and cancel schedules?')) void send({ kind: 'stopAll' });
          }}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
