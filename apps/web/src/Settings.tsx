import { ComputerSettings, ProjectSharing } from './Computers';
import type { Computers } from '../../../packages/contracts/src/computers';
import { SavedKeys } from './Secrets';
import { ExtensionsSetting } from './ExtensionsSetting';
import { AgentLibrarySetting } from './AgentLibrary';
import { ProfilesSetting } from './ProfilesSetting';
import { MemorySetting } from './MemorySetting';
import { NoticesSetting } from './NoticesSetting';
import { VoiceSetting } from './VoiceSetting';
import { TaskPreferencesSetting } from './TaskPreferences';
import { Dropdown } from './Dropdown';
import { SpecialistSetting } from './SpecialistSetting';
import { ProjectContextSettings } from './ProjectContext';
import { DefaultModelSetting, type ModelPreference } from './DefaultModel';
import { ChatTextSetting, type ChatText } from './ChatTextSetting';
import { WorkspaceManager } from './Workspaces';
import { MachineLimits } from './MachineLimits';
import { WakeSettings } from './Wake';
import { RuntimeCheck, RuntimeText } from './RuntimeCheck';
import { HeavyTasks } from './HeavyTasks';
import { DeviceCheck } from './DeviceCheck';
import { RoutingSetting } from './PairedTask';
import { isMeasuring } from './RenderPlanner';
import { PairRecovery, hasRecovery } from './PairRecovery';
import { PhoneSettings } from './phone/PhoneSettings';
import { DeviceLink } from './DeviceLink';
import {
  addTransitionType,
  startTransition,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  ViewTransition,
  type ReactNode,
} from 'react';
import {
  BookOpenText,
  Boxes,
  ExternalLink,
  GitFork,
  HardDrive,
  MicOff,
  Monitor,
  Moon,
  Palette,
  Puzzle,
  Search,
  ShieldCheck,
  Server,
  SlidersHorizontal,
  Sun,
  UsersRound,
  X,
  Zap,
} from 'lucide-react';
import type { CoordinationSettings } from '../../../packages/contracts/src/coordination.ts';
import {
  autoSettleMinutes,
  type Account,
  type AutoSettleSettings,
  type Snapshot,
} from '../../../packages/contracts/src/index.ts';
import { AccountDrainage } from './AccountDrainage';
import type { DrainageChange } from '../../../packages/contracts/src/account-drainage.ts';
import { Accounts } from './Accounts';
import { Modal, type ModalControls } from './Tools';
import { arcadeGames } from '../../../packages/extensions/src/games.ts';
import './settings.css';

const extensionKeywords = [
  'package permissions import enable disable rollback installed add-on plugin arcade game agent',
  ...arcadeGames.map((entry) => [entry.name, 'keywords' in entry ? entry.keywords : ''].join(' ')),
  'pulse pairs parallel planner hardware capacity workloads',
]
  .join(' ')
  .toLowerCase();

const categories = {
  General: SlidersHorizontal,
  Theme: Palette,
  Providers: UsersRound,
  Models: Boxes,
  'Project context': BookOpenText,
  'Isolated workspaces': GitFork,
  Storage: HardDrive,
  Computers: Server,
  Machines: Monitor,
  Extensions: Puzzle,
};
type Category = keyof typeof categories;
const categoryMotion = { default: 'none', category: 'settings-category' };
type Section = {
  category: Category;
  also?: Category;
  title?: string;
  items: { keywords: string; control: ReactNode }[];
};

// Load editors only on first use, then retain drafts and pairing progress across searches.
function SettingItem({ visible, children }: { visible: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(false);
  useEffect(() => {
    if (visible) setVisited(true);
  }, [visible]);
  if (!visible && !visited) return null;
  return (
    <div className="settings-item" hidden={!visible}>
      {children}
    </div>
  );
}

const settleOptions = autoSettleMinutes.map((minutes) => {
  const interval = minutes === 60 ? '1 hour' : minutes === 1 ? '1 minute' : minutes + ' minutes';
  return { value: String(minutes), label: minutes === 0 ? 'Immediately' : 'After ' + interval };
});

function AutoSettleSetting({
  value,
  online,
  save,
}: {
  value: AutoSettleSettings;
  online: boolean;
  save: (value: AutoSettleSettings) => Promise<unknown>;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const disabled = saving || !online;
  async function change(next: AutoSettleSettings) {
    if (disabled || (next.enabled === value.enabled && next.minutes === value.minutes)) return;
    setSaving(true);
    setFailed(false);
    try {
      await save(next);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="setting thread-default">
      <div className="setting-line">
        <b>Auto-settle threads</b>
        <div
          className="segments"
          role="group"
          aria-label="Auto-settle threads"
          aria-describedby="settle-hint"
        >
          {[true, false].map((enabled) => (
            <button
              key={String(enabled)}
              disabled={disabled}
              aria-pressed={value.enabled === enabled}
              onClick={() => void change({ ...value, enabled })}
            >
              {enabled ? 'On' : 'Off'}
            </button>
          ))}
        </div>
      </div>
      <p id="settle-hint">
        Move finished chats to Settled on this machine. A follow-up brings them back to Working.
      </p>
      <div className="settle-timing" inert={!value.enabled}>
        <div>
          <label>
            When a chat finishes
            <Dropdown
              aria-label="Auto-settle delay"
              value={String(value.minutes)}
              disabled={disabled || !value.enabled}
              onChange={(choice) => {
                const minutes = autoSettleMinutes.find((option) => String(option) === choice);
                if (minutes !== undefined) void change({ ...value, minutes });
              }}
              options={settleOptions}
            />
          </label>
        </div>
      </div>
      <div className="save-feedback">
        <small role="alert" hidden={!failed}>
          Couldn’t save auto-settle settings. Try again.
        </small>
      </div>
    </div>
  );
}

function MicrophoneSetting({ forget }: { forget: () => Promise<void> }) {
  const [status, setStatus] = useState<'idle' | 'saving' | 'forgotten' | 'error'>('idle');
  const reset = async () => {
    setStatus('saving');
    try {
      await forget();
      setStatus('forgotten');
    } catch {
      setStatus('error');
    }
  };
  return (
    <div className="setting">
      <button disabled={status === 'saving'} onClick={reset}>
        <MicOff size={16} />
        Forget microphone permission
      </button>
      {status === 'forgotten' && <p role="status">Hive will ask again the next time you dictate.</p>}
      {status === 'error' && <p role="alert">Could not forget microphone permission. Try again.</p>}
    </div>
  );
}

const desktopOptions = [
  {
    key: 'keepRunning',
    title: 'Keep Hive running when closed',
    description: 'Tasks and schedules continue while this PC is awake. Right-click the tray icon to quit.',
  },
  {
    key: 'notifications',
    title: 'Desktop notifications',
    description:
      'Background alerts cover approvals, usage limits and interrupted or failed tasks without showing thread details.',
  },
] as const;
type DesktopSettings = import('../../../packages/contracts/src/updates.ts').DesktopSettings;
function DesktopOptions() {
  const [options, set] = useState<DesktopSettings>();
  const [busy, save] = useState(false);
  const [error, fail] = useState(false);
  async function update(next?: DesktopSettings) {
    save(true);
    fail(false);
    try {
      set(await window.hiveDesktop!.background!(next));
    } catch {
      fail(true);
    } finally {
      save(false);
    }
  }
  useEffect(() => {
    void update();
  }, []);
  return (
    <>
      {desktopOptions.map(({ key, title, description }) => (
        <div className="setting desktop-option" key={key}>
          <div className="setting-line">
            <b>{title}</b>
            <div className="segments" role="group" aria-label={title}>
              {[true, false].map((value) => (
                <button
                  key={String(value)}
                  disabled={!options || busy}
                  aria-pressed={options?.[key] === value}
                  onClick={() => {
                    if (options && options[key] !== value) void update({ ...options, [key]: value });
                  }}
                >
                  {value ? 'On' : 'Off'}
                </button>
              ))}
            </div>
          </div>
          <p>{description}</p>
        </div>
      ))}
      {error && (
        <p role="alert">
          Could not update desktop settings. <button onClick={() => void update()}>Reload</button>
        </p>
      )}
    </>
  );
}

const threadDefaults = [
  {
    key: 'isolate',
    title: 'Start new threads in their own worktree',
    description: 'Edits stay separate until you integrate them into the project.',
    keywords: 'default git separate project folder keep on off',
  },
  {
    key: 'awareness',
    title: 'Show threads what others are working on',
    description:
      'Project threads share titles, status, task summaries and changed filenames. Messages stay private.',
    keywords: 'awareness share files overlap one-line summary message contents on off',
  },
] as const;

const projectUrl = 'https://github.com/HiveCodeApp/hive-code';

export function SettingsModal({
  version,
  library,
  extensions,
  playGame,
  state,
  defaultModel,
  setDefaultModel,
  modal,
  selectAccount,
  dark,
  theme,
  chatText,
  setChatText,
  turnMode,
  permission,
  autoTitles,
  saveAutoSettle,
  saveDrainage,
  saveDefaults,
  computers,
  showComputers,
  hostProjects,
  machines,
  health,
  online,
}: {
  version?: string;
  library?: boolean;
  extensions?: boolean;
  playGame: (id: string) => void;
  online: boolean;
  state: Snapshot;
  defaultModel?: ModelPreference;
  setDefaultModel: (value?: ModelPreference) => void;
  modal: ModalControls;
  selectAccount: (account?: Account) => void;
  dark: boolean;
  theme: (value: boolean) => void;
  chatText: ChatText;
  setChatText: (next: ChatText) => void;
  computers?: Computers;
  showComputers?: boolean;
  hostProjects?: boolean;
  machines: ReactNode;
  health: ReactNode;
  turnMode?: Snapshot['permission'];
  permission: (mode: Snapshot['permission']) => Promise<unknown>;
  autoTitles: (enabled: boolean) => Promise<unknown>;
  saveDrainage: (value: DrainageChange) => Promise<unknown>;
  saveAutoSettle: (value: AutoSettleSettings) => Promise<unknown>;
  saveDefaults: (values: CoordinationSettings) => Promise<unknown>;
}) {
  const currentMode = turnMode ?? state.permission;
  const machineMode = state.permission === 'auto' ? 'Auto' : 'Ask';
  const [saving, save] = useState(false),
    [error, fail] = useState('');
  const change = async (mode: Snapshot['permission'] | boolean) => {
    if (!online || saving || mode === state.autoTitles || (mode === currentMode && mode === state.permission))
      return;
    save(true);
    fail('');
    try {
      if (typeof mode === 'boolean') await autoTitles(mode);
      else await permission(mode);
    } catch (error) {
      fail((error as Error).message);
    } finally {
      save(false);
    }
  };

  const defaults = state.coordination;
  const [savingDefault, setSavingDefault] = useState<keyof CoordinationSettings>();
  const [failedDefault, setFailedDefault] = useState<keyof CoordinationSettings>();
  async function changeDefault(key: keyof CoordinationSettings, enabled: boolean) {
    if (!online || !defaults || savingDefault || defaults[key] === enabled) return;
    setSavingDefault(key);
    setFailedDefault(undefined);
    try {
      await saveDefaults({ isolate: defaults.isolate, awareness: defaults.awareness, [key]: enabled });
    } catch {
      setFailedDefault(key);
    } finally {
      setSavingDefault(undefined);
    }
  }

  const [category, setCategory] = useState<Category>(
    showComputers ? 'Computers' : library ? 'Project context' : extensions ? 'Extensions' : 'General',
  );
  const [query, setQuery] = useState(library ? 'agent library' : '');
  const search = useRef<HTMLInputElement>(null);
  const accountBack = useRef<() => boolean>(null);
  const results = useRef<HTMLDivElement>(null);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = terms.length > 0;
  const extensionsVisible = searching
    ? terms.every((term) => ('extensions local extensions ' + extensionKeywords).includes(term))
    : category === 'Extensions';
  const phoneKeywords =
    'phone mobile companion pairing control approvals watch revoke permissions private address tailscale serve ssh tunnel';
  const phonesVisible = searching
    ? terms.every((term) => ('machines connections ' + phoneKeywords).includes(term))
    : category === 'Machines';
  function select(next: Category) {
    const update = () => {
      setCategory(next);
      setQuery('');
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return update();
    startTransition(() => {
      addTransitionType('category');
      update();
    });
  }
  function clearSearch() {
    setQuery('');
    search.current?.focus();
  }
  useLayoutEffect(() => {
    results.current?.scrollTo(0, 0);
  }, [category, query]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented)
        return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, [role="combobox"], [contenteditable]')
      )
        return;
      event.preventDefault();
      search.current?.focus();
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);

  const [checkingWindow, setCheckingWindow] = useState(false);
  const busy =
    !online ||
    state.hardware?.phase === 'checking' ||
    state.hardware?.projectCheck?.phase === 'checking' ||
    state.threads.some((t) => t.active) ||
    !!state.hardware?.local.gpuBusy ||
    (!!state.trial && !['done', 'stopped'].includes(state.trial.phase)) ||
    !!state.batch?.active ||
    state.encoder === 'testing' ||
    isMeasuring(state.render);
  const sections: Section[] = [
    {
      category: 'Computers',
      title: 'Where chats run',
      items: [
        {
          keywords: 'SSH add server preferred rename install update retry remove',
          control: computers && <ComputerSettings list={computers} />,
        },
      ],
    },
    {
      category: computers ? 'Computers' : 'Project context',
      title: 'Chats in this project',
      items: [
        {
          keywords: 'Keep on this PC computer sharing copies',
          control: (computers || hostProjects) && <ProjectSharing />,
        },
      ],
    },

    {
      category: 'Theme',
      title: 'Appearance',
      items: [
        {
          keywords: 'interface dark light color mode',
          control: (
            <div className="setting-line color-mode">
              <b>Color mode</b>
              <div className="segments" role="group" aria-label="Appearance">
                <button aria-pressed={dark} onClick={() => theme(true)}>
                  <Moon size={14} />
                  Dark
                </button>
                <button aria-pressed={!dark} onClick={() => theme(false)}>
                  <Sun size={14} />
                  Light
                </button>
              </div>
            </div>
          ),
        },
      ],
    },
    {
      category: 'Theme',
      title: 'Chat text',
      items: [
        {
          keywords:
            'appearance font family size typography typeface messages replies composer preview inter system sans serif jetbrains mono monospace smaller larger reset',
          control: <ChatTextSetting value={chatText} change={setChatText} />,
        },
      ],
    },
    {
      category: 'General',
      title: 'Threads',
      items: [
        {
          keywords: 'permissions ask auto approvals review sandbox commands project edits',
          control: (
            <div className="setting">
              <div className="setting-line">
                <b>Permissions</b>
                <div
                  className="segments"
                  role="group"
                  aria-label={
                    turnMode ? 'Permissions for this turn and future turns' : 'Permissions for future turns'
                  }
                >
                  <button
                    disabled={!online || saving}
                    aria-pressed={currentMode === 'auto'}
                    onClick={() => void change('auto')}
                  >
                    <Zap size={14} />
                    Auto
                  </button>
                  <button
                    disabled={!online || saving}
                    aria-pressed={currentMode === 'ask'}
                    onClick={() => void change('ask')}
                  >
                    <ShieldCheck size={14} />
                    Ask
                  </button>
                </div>
              </div>
              <p>
                {currentMode === 'auto'
                  ? 'Auto allows project edits and commands, with Codex reviewing eligible requests and Claude using your full access when no sandbox is available.'
                  : 'Review permission requests before Hive proceeds.'}
              </p>
              <small>
                <RuntimeText
                  text={
                    turnMode
                      ? `Changes apply to this turn (${turnMode === 'auto' ? 'Auto' : 'Ask'}) and new turns (${machineMode}) on this machine.`
                      : 'Applies to new turns on this machine only.'
                  }
                />
              </small>
            </div>
          ),
        },
        {
          keywords: 'AI thread titles automatic naming first prompt model tokens local on off',
          control: (
            <div className="setting">
              <div className="setting-line">
                <b>AI thread titles</b>
                <div className="segments" role="group" aria-label="AI thread titles">
                  {[true, false].map((enabled) => (
                    <button
                      key={String(enabled)}
                      disabled={!online || saving}
                      aria-pressed={state.autoTitles === enabled}
                      onClick={() => void change(enabled)}
                    >
                      {enabled ? 'On' : 'Off'}
                    </button>
                  ))}
                </div>
              </div>
              <p>
                {state.autoTitles
                  ? 'Each AI title uses about 40 extra tokens.'
                  : 'Hive names threads locally from the first prompt. No extra tokens.'}
              </p>
            </div>
          ),
        },
        {
          keywords:
            'auto-settle autosettle automatic settled finished chats completed replies delay timer minutes immediately working sidebar on off',
          control: <AutoSettleSetting value={state.autoSettle} online={online} save={saveAutoSettle} />,
        },
      ],
    },
    {
      category: 'General',
      title: 'Desktop',
      items: [
        {
          keywords:
            'close background tray keep running tasks schedules desktop notifications alerts approvals usage limits',
          control: window.hiveDesktop?.background && <DesktopOptions />,
        },
      ],
    },
    {
      category: 'General',
      title: 'Voice',
      items: [
        {
          keywords: 'dictation microphone voice project dictionary spelling read aloud offline playback',
          control: <VoiceSetting key={state.project} state={state} />,
        },
        {
          keywords: 'forget microphone permission reset mic dictation audio recording',
          control: window.hiveDesktop?.forgetMicrophone && (
            <MicrophoneSetting forget={window.hiveDesktop.forgetMicrophone} />
          ),
        },
      ],
    },
    {
      category: 'General',
      title: 'About',
      items: [
        {
          keywords:
            'hive code version release updates project github open source report a problem bug issues support',
          control: (
            <div className="about-hive">
              <b>
                <RuntimeText text={version ? 'Version ' + version : 'Hive'} />
              </b>
              <a
                className="chat-link"
                href={projectUrl}
                data-tip={projectUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Hive Code <ExternalLink size={13} />
              </a>
              <a
                className="chat-link"
                href={projectUrl + '/issues'}
                data-tip={projectUrl + '/issues'}
                target="_blank"
                rel="noopener noreferrer"
              >
                Report a problem <ExternalLink size={13} />
              </a>
            </div>
          ),
        },
        {
          keywords:
            'workspace health diagnostics copy problems storage space battery service build version connection slots usage unsent drafts restart update issues',
          control: health,
        },
        {
          keywords:
            'licenses and notices third-party notices third party software dependencies licences credits attribution Apache',
          control: <NoticesSetting />,
        },
      ],
    },
    {
      category: 'Providers',
      items: [
        {
          keywords:
            'accounts add edit rename manage disconnect remove sign in login provider ChatGPT OpenAI Codex Claude Anthropic billing subscription',
          control: (
            <Accounts
              state={state}
              first={false}
              done={selectAccount}
              settings={{ back: accountBack, searching }}
            />
          ),
        },
        {
          keywords: 'account drainage order usage limit switch accounts automatically ChatGPT Codex Claude',
          control: <AccountDrainage state={state} online={online} save={saveDrainage} />,
        },
      ],
    },
    {
      category: 'Models',
      title: 'New threads',
      items: [
        {
          keywords: 'default model automatic account provider ChatGPT Codex Claude',
          control: (
            <DefaultModelSetting accounts={state.accounts} value={defaultModel} change={setDefaultModel} />
          ),
        },
      ],
    },
    {
      category: 'Models',
      title: 'Task preferences',
      items: [
        {
          keywords:
            'automatic suggestions choose model by task classifier keywords rules writing research coding tests',
          control: !state.scratchWorkspace && <TaskPreferencesSetting key={state.project} state={state} />,
        },
      ],
    },
    {
      category: 'Project context',
      title: 'Saved keys',
      items: [{ keywords: 'api secrets private keys forget', control: <SavedKeys key={state.project} /> }],
    },
    {
      category: 'Project context',
      title: 'Context for new threads',
      items: [
        {
          keywords:
            'project notes use in new threads preview instructions git commits github repository suggestions guide tokens',
          control: <ProjectContextSettings key={state.project} project={state.project} />,
        },
      ],
    },
    {
      category: 'Project context',
      title: 'Agent library',
      items: [
        {
          keywords: 'roles reusable assignment preset focus review reviewer swarm zerg team',
          control: !state.scratchWorkspace && <AgentLibrarySetting key={state.project} />,
        },
      ],
    },
    {
      category: 'Project context',
      title: 'Project specialist',
      items: [
        {
          keywords:
            'agent memory instructions saved decision convention preference forget local normal chats',
          control: !state.scratchWorkspace && (
            <SpecialistSetting key={state.project} project={state.project} />
          ),
        },
      ],
    },
    {
      category: 'Project context',
      title: 'Saved specialists',
      items: [
        {
          keywords: 'profile library delegation tool access instructions skills specialist team',
          control: !state.scratchWorkspace && <ProfilesSetting key={state.project} state={state} />,
        },
      ],
    },
    {
      category: 'Project context',
      title: 'Saved memories',
      items: [
        {
          keywords:
            'memory global project agent specialist thread swarm private review disable pin export forget',
          control: !state.scratchWorkspace && <MemorySetting key={state.project} state={state} />,
        },
      ],
    },
    {
      category: 'Isolated workspaces',
      title: 'Thread defaults on this machine',
      items: threadDefaults.map(({ key, title, description, keywords }) => {
        const unavailable = key === 'isolate' && !defaults?.isolation;
        return {
          keywords: [title, description, keywords].join(' '),
          control: defaults && (
            <div className="setting thread-default">
              <div className="setting-line">
                <b>{title}</b>
                <div
                  className="segments"
                  role="group"
                  aria-label={title}
                  aria-describedby={key + '-description'}
                >
                  {[true, false].map((enabled) => (
                    <button
                      key={String(enabled)}
                      disabled={!online || !!savingDefault || unavailable}
                      aria-pressed={defaults[key] === enabled}
                      onClick={() => void changeDefault(key, enabled)}
                    >
                      {enabled ? 'On' : 'Off'}
                    </button>
                  ))}
                </div>
              </div>
              <p id={key + '-description'}>
                {unavailable
                  ? 'This project can’t create Git worktrees, so new threads use the project folder.'
                  : description}
              </p>
              <div className="save-feedback">
                <small role="status" hidden={savingDefault !== key}>
                  Saving…
                </small>
                <small role="alert" hidden={failedDefault !== key}>
                  Couldn’t save this setting. Try again.
                </small>
              </div>
            </div>
          ),
        };
      }),
    },
    {
      category: 'Storage',
      also: 'Isolated workspaces',
      title: 'Storage and workspace cleanup',
      items: [
        {
          keywords:
            'database size bytes drive space attachments automatic cleanup pin unpin path git checkout worktrees retention remove preview days',
          control: <WorkspaceManager threads={state.threads} readOnly={!online} />,
        },
      ],
    },
    {
      category: 'Machines',
      title: 'Machine activity',
      items: [
        {
          keywords:
            'pool computer devices hardware processor memory CPU GPU agents simultaneous turns capacity',
          control: machines,
        },
        {
          keywords:
            'heavy tasks build test training compute GPU CPU memory slots parallel concurrency capacity simultaneous limit',
          control: state.heavy && <HeavyTasks state={state} online={online} />,
        },
      ],
    },
    {
      category: 'Machines',
      title: 'Machine limits',
      items: [
        {
          keywords:
            'gpu vram load free memory battery floor charging idle interactive use worker faster automatic routing performance',
          control: state.hardware?.control && <MachineLimits state={state} online={online} />,
        },
      ],
    },
    {
      category: 'Machines',
      title: 'Hardware checks',
      items: [
        {
          keywords:
            'host GPU runtimes driver accelerator CUDA ROCm HIP PyTorch Metal MPS Python NVIDIA AMD Apple',
          control: <RuntimeCheck state={state} busy={busy || checkingWindow} />,
        },
        {
          keywords: 'project Python venv environment PyTorch torch CUDA Metal MPS HIP GPU',
          control: state.hardware?.projectCheck && (
            <RuntimeCheck state={state} busy={busy || checkingWindow} project />
          ),
        },
        {
          keywords: 'this window device WebGPU browser CPU compare calculations',
          control: <DeviceCheck busy={busy} onRunning={setCheckingWindow} />,
        },
      ],
    },
    {
      category: 'Machines',
      title: 'Paired task recovery',
      items: [
        {
          keywords:
            'recover interrupted paired task reconnect saved reply code check worker release hold inspect late result',
          control: hasRecovery(state) && <PairRecovery state={state} online={online} />,
        },
      ],
    },
    {
      category: 'Machines',
      title: 'Automatic routing',
      items: [
        {
          keywords:
            'project tasks placement allow permissions paired workers handoff send remote computers eligible tasks rules gpu builds tests',
          control: state.handoff?.placement && <RoutingSetting state={state} online={online} />,
        },
      ],
    },
    {
      category: 'Machines',
      title: 'Connections',
      items: [
        {
          keywords:
            'machine pairing link devices invitation code join shared folder sync reports snippet trusted',
          control: <DeviceLink />,
        },
        {
          keywords: 'Wake-on-LAN wol wake sleeping workers hardware address MAC network paired devices',
          control: state.wakeConfigured && state.machines.length > 0 && (
            <WakeSettings state={state} online={online} />
          ),
        },
        {
          keywords: phoneKeywords,
          control: (
            <PhoneSettings online={online} visible={phonesVisible} canOfferVoice={!state.secondaryProject} />
          ),
        },
      ],
    },
    {
      category: 'Extensions',
      title: 'Local extensions',
      items: [
        {
          keywords: extensionKeywords,
          control: (
            <ExtensionsSetting
              visible={extensionsVisible}
              search={query}
              state={state.extensions}
              online={online}
              play={playGame}
            />
          ),
        },
      ],
    },
  ];
  const groups = sections.map((section) => {
    const items = section.items.map((item) => {
      const text = [section.category, section.also, section.title, item.keywords].join(' ').toLowerCase();
      const visible =
        !!item.control &&
        (searching
          ? terms.every((term) => text.includes(term))
          : section.category === category || section.also === category);
      return { ...item, visible };
    });
    return { ...section, items, visible: items.some((item) => item.visible) };
  });
  const current = searching ? 'Search results' : category;
  return (
    <Modal
      title="Settings"
      modal={modal}
      onEscape={() => {
        if (accountBack.current?.()) return;
        if (query) clearSearch();
        else void modal.dismiss();
      }}
      actions={
        <>
          <span aria-hidden="true" className="settings-divider">
            /
          </span>
          <ViewTransition update={categoryMotion}>
            <strong className="settings-current">{current}</strong>
          </ViewTransition>
          <Dropdown
            className="settings-select"
            aria-label="Settings category"
            value={current}
            onChange={(value) => select(value as Category)}
            options={[
              ...(searching ? [{ disabled: true, value: current, label: current }] : []),
              ...Object.keys(categories)
                .filter((name) => name !== 'Computers' || computers)
                .map((name) => ({ value: name, label: name })),
            ]}
          />
        </>
      }
    >
      <div className="settings-sidebar">
        <div className="settings-search">
          <Search size={17} />
          <input
            ref={search}
            role="searchbox"
            aria-label="Search settings"
            placeholder="Search settings"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <button aria-label="Clear search" onClick={clearSearch}>
              <X size={15} />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </div>
        <div className="settings-categories" role="navigation" aria-label="Settings categories">
          {Object.entries(categories)
            .filter(([name]) => name !== 'Computers' || computers)
            .map(([name, Icon]) => (
              <button
                key={name}
                aria-current={current === name ? 'page' : undefined}
                onClick={() => select(name as Category)}
              >
                <Icon size={17} />
                {name}
              </button>
            ))}
        </div>
      </div>
      <ViewTransition update={categoryMotion}>
        <div className="settings-content" ref={results}>
          {error && <p role="alert">{error}</p>}
          {!groups.some((group) => group.visible) && (
            <div className="settings-empty" role="status">
              <Search size={22} />
              <b>No matching settings</b>
              <button onClick={clearSearch}>Back to {category}</button>
            </div>
          )}
          {groups.map((group) => (
            <section key={group.title ?? group.category} hidden={!group.visible}>
              {group.title && (
                <h3>
                  {searching && <span>{group.category} / </span>}
                  {group.title}
                </h3>
              )}
              <div className="settings-card">
                {group.items.map((item) => (
                  <SettingItem key={item.keywords} visible={item.visible}>
                    {/* Pending accounts persist on the host. On return, offer the list
                        and let users pick which sign-in to continue. */}
                    {item.visible || group.category !== 'Providers' ? item.control : null}
                  </SettingItem>
                ))}
              </div>
            </section>
          ))}
        </div>
      </ViewTransition>
    </Modal>
  );
}
