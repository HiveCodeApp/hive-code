import {
  Component,
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  ViewTransition,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  Gamepad2,
  Maximize2,
  Minimize2,
  PanelBottom,
  PictureInPicture2,
  Puzzle,
  Search,
  WifiOff,
  X,
} from 'lucide-react';
import { gameEvent, type GameSlot } from '../../../../packages/extensions/src/api.ts';
import type { ArcadeFrame } from '../../../../packages/extensions/src/popout.ts';
import { useDialogSurface, useModal } from '../Tools';
import type { Flight } from './activity';
import { ArcadeActivity } from './ArcadeActivity';
import type { DraftVideo } from './rhythm/task';
import { routes, Run } from './course';
import { circuit } from './circuit';
import { LockRun } from './lock';
import { SwarmRun } from './SwarmRun';
import { Tour } from './midway/tour';
import { ArcadeSound } from './sound';
import { gameArt } from './tiles';
import type { StratosSession } from './stratos/Stratos';
import type { AimSession } from './aim/AimRelay';
import type { VaultRun } from './vault/run';
import type { FloeSession } from './floe/FloeFox';
import type { RhythmRun } from './rhythm/run';
import type { Race } from './FlightDeck';
import './rush.css';

type RollModule = typeof import('./FlightDeck') | null | undefined;
const LocalGame = lazy(() => import('./LocalGame'));
const PairsGame = lazy(() => import('./PairsGame'));
const Circuit = lazy(() => import('./SignalLink'));
const LockShift = lazy(() => import('./LockShift'));
const SwarmSurvival = lazy(() => import('./SwarmSurvival'));
const Stratos = lazy(() => import('./stratos/Stratos'));
const AimRelay = lazy(() => import('./aim/AimRelay'));
const Midway = lazy(() => import('./midway/Midway'));
const VaultTanks = lazy(() => import('./vault/VaultTanks'));
const FloeFox = lazy(() => import('./floe/FloeFox'));
const RooftopRhythm = lazy(() => import('./rhythm/RooftopRhythm'));

type GameProps = { flight: Flight; held: boolean; sound: ArcadeSound };
type Game = {
  key: string;
  slot: GameSlot;
  prepare?: (flight: Flight, roll: RollModule) => void;
  cancel?: () => void;
  dispose?: () => void;
  play: (props: GameProps, roll: RollModule, draftVideo?: DraftVideo) => ReactNode;
};

function createGame(slot: GameSlot, key: string): Game {
  const { game } = slot;
  if (game.template === 'pairs') {
    const session = { config: game };
    return {
      slot,
      key,
      play: ({ flight, held }) => <PairsGame session={session} flight={flight} held={held} />,
    };
  }
  switch (game.game) {
    case 'league':
    case 'tokenwild': {
      const id = game.game;
      const session: { frame?: HTMLIFrameElement } = {};
      return {
        key,
        slot,
        dispose: () => session.frame?.remove(),
        play: ({ held }) => <LocalGame session={session} game={id} title={slot.name} held={held} />,
      };
    }
    case 'rhythm': {
      const session: { run?: RhythmRun } = {};
      return {
        key,
        slot,
        play: (props, _, draftVideo) => (
          <RooftopRhythm session={session} draftVideo={draftVideo} {...props} />
        ),
      };
    }
    case 'floe': {
      const session: FloeSession = {};
      return { key, slot, play: (props) => <FloeFox session={session} {...props} /> };
    }
    case 'roll': {
      const race: Race = { run: new Run(routes.findIndex((r) => r.precision)), paused: false, eco: false };
      return {
        slot,
        key,
        prepare: (activity, roll) => roll?.warmUp(race, activity),
        cancel: () => race.warm?.cancel(),
        play: (props, roll) => {
          if (roll === null) return <p role="alert">Couldn’t load Agent Roll. Try reopening the arcade.</p>;
          if (!roll) return <p role="status">Loading game…</p>;
          return <roll.default race={race} {...props} />;
        },
      };
    }
    case 'signal': {
      const network = circuit();
      return { key, slot, play: (props) => <Circuit session={network} {...props} /> };
    }
    case 'lock': {
      const locks = new LockRun();
      return { key, slot, play: (props) => <LockShift run={locks} {...props} /> };
    }
    case 'survival': {
      const swarm = new SwarmRun();
      return { key, slot, play: (props) => <SwarmSurvival run={swarm} {...props} /> };
    }
    case 'midway': {
      const tour = new Tour();
      return { key, slot, play: (props) => <Midway tour={tour} {...props} /> };
    }
    case 'stratos': {
      const session: StratosSession = {};
      return {
        key,
        slot,
        play: (props) => <Stratos session={session} {...props} />,
        dispose: () => {
          session.current?.dispose();
          session.current = undefined;
        },
      };
    }
    case 'aim': {
      const aim: AimSession = {};
      return { key, slot, play: (props) => <AimRelay session={aim} {...props} /> };
    }
    case 'vault': {
      const session: { run?: VaultRun } = {};
      return { key, slot, play: (props) => <VaultTanks session={session} {...props} /> };
    }
  }
}

// Hold on to a board while navigating. A revoked or replaced extension loses
// its session immediately. Unrelated catalog changes keep other games alive.
function useGames(slots: GameSlot[], open: boolean) {
  const [library, change] = useState<{ signature: string; games: Game[] }>({ signature: '', games: [] });
  const active = useRef<Game[]>([]);
  useLayoutEffect(() => {
    for (const game of active.current) if (!library.games.includes(game)) game.dispose?.();
    active.current = library.games;
  }, [library.games]);
  useEffect(() => () => active.current.forEach((game) => game.dispose?.()), []);
  const signature = JSON.stringify(slots);
  if ((open || library.games.length) && signature !== library.signature) {
    const games = slots.map((slot) => {
      const key = JSON.stringify(slot);
      return library.games.find((game) => game.key === key) ?? createGame(slot, key);
    });
    change({ signature, games });
    return games;
  }
  return library.games;
}

function Gallery({
  roll,
  activity,
  games,
  query,
  search,
  choose,
}: {
  roll: RollModule;
  activity: Flight;
  games: Game[];
  query: string;
  search: (term: string) => void;
  choose: (game: Game) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // The selected game claims its prepared frame in its layout effect.
  // Release any unused GPU resources after that handoff.
  useEffect(() => () => games.forEach((game) => game.cancel?.()), [games]);
  const term = useDeferredValue(query.trim().toLowerCase());
  const results = games.filter((game) => (game.slot.name + ' ' + game.slot.id).toLowerCase().includes(term));
  return (
    <div className="rush-gallery">
      <div className="rush-search">
        <Search size={17} />
        <input
          ref={input}
          aria-label="Search games"
          placeholder="Search games"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape' && query) {
              e.preventDefault();
              search('');
            }
            if (e.key === 'Enter' && results.length === 1 && term === query.trim().toLowerCase())
              choose(results[0]);
          }}
        />
        {query && (
          <button
            aria-label="Clear search"
            onClick={() => {
              search('');
              input.current?.focus();
            }}
          >
            <X size={16} />
          </button>
        )}
      </div>
      <div className="rush-grid" role="group" aria-label="Choose game">
        {results.map((game) => (
          <ViewTransition key={game.key} default="arcade-tile">
            <button
              onPointerEnter={() =>
                game.prepare?.(gameEvent(game.slot.activity, activity, false).flight, roll)
              }
              onFocus={() => game.prepare?.(gameEvent(game.slot.activity, activity, false).flight, roll)}
              onClick={() => choose(game)}
            >
              <span {...gameArt(game.slot.game)} aria-hidden />
              <b>{game.slot.name}</b>
              {!game.slot.bundled && <small>{game.slot.id}</small>}
            </button>
          </ViewTransition>
        ))}
        {!results.length && (
          <p role="status">
            {games.length ? 'No games found. Try another title.' : 'Enable a game in Settings → Extensions.'}
          </p>
        )}
      </div>
    </div>
  );
}

class GameBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p role="alert">Couldn’t load this game. Try switching games or reopening the arcade.</p>
    ) : (
      this.props.children
    );
  }
}

function Play({
  game,
  settings,
  roll,
  draftVideo,
}: {
  game: Game;
  settings: GameProps;
  roll: RollModule;
  draftVideo?: DraftVideo;
}) {
  const event = gameEvent(game.slot.activity, settings.flight, settings.held);
  return game.play({ flight: event.flight, held: event.held, sound: settings.sound }, roll, draftVideo);
}

// Both the main gallery and the detached renderer consume this projection.
// No code in this component can decide a request, send a message or run a job.
export function ArcadePlayer({
  frame,
  open,
  close,
  review,
  initial,
  manage,
  draftVideo,
  detach,
  detached,
  pin,
  error,
}: {
  frame: ArcadeFrame;
  open: boolean;
  close: () => void;
  review: (revision: number) => void;
  initial?: string;
  manage?: () => void;
  draftVideo?: DraftVideo;
  detach?: () => void;
  detached?: boolean;
  pin?: (id?: string) => void;
  error?: string;
}) {
  const games = useGames(frame.games, open);
  const previousGames = useRef<Game[]>([]);
  useLayoutEffect(() => {
    for (const entry of previousGames.current) {
      if (!games.includes(entry)) entry.dispose?.();
    }
    previousGames.current = games;
  }, [games]);
  useLayoutEffect(() => () => previousGames.current.forEach((game) => game.dispose?.()), []);
  const [sound] = useState(() => new ArcadeSound());
  const [key, select] = useState('');
  const [query, search] = useState('');
  // Select before any child effects run. A layout effect here could briefly
  // restart the previous game's renderer when opening a different game.
  const [present, setPresent] = useState(false);
  if (open !== present) {
    setPresent(open);
    select(open ? (games.find((game) => game.slot.id === initial)?.key ?? '') : '');
    search('');
  }
  const [roll, setRoll] = useState<RollModule>();
  const [large, expand] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const modal = useModal(close);
  const { dialog, dismiss } = modal;
  const surface = useDialogSurface(modal, open);
  const held = frame.hold === 'offline';
  const selected = games.find((game) => game.key === key);
  const hasRoll = games.some(({ slot }) => slot.game.template === 'bundled' && slot.game.game === 'roll');
  const current = frame.flight;
  useEffect(() => {
    if (open && hasRoll && !roll) void import('./FlightDeck').then(setRoll, () => setRoll(null));
  }, [open, hasRoll]);
  useLayoutEffect(() => {
    if (key && !selected) {
      sound.stop();
      select('');
      search('');
    }
  }, [key, selected, sound]);
  useLayoutEffect(() => {
    if (held) sound.stop();
    else if (open && selected && selected.slot.game.template === 'bundled') sound.enable();
  }, [held, open, selected, sound]);
  useLayoutEffect(() => {
    if (!open) return;
    const quiet = () => sound.stop();
    window.addEventListener('blur', quiet);
    return () => {
      window.removeEventListener('blur', quiet);
      sound.close();
    };
  }, [open, sound]);
  useLayoutEffect(() => {
    if (!open) return;
    dialog.current?.focus({ preventScroll: true });
    const onFullscreen = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen);
      if (document.fullscreenElement === document.documentElement)
        void document.exitFullscreen().catch(() => {});
      setFullscreen(false);
    };
  }, [open, dialog]);
  if (!open) return null;
  // The header has one size button. F11 reaches fullscreen from the main window.
  const windowed = detached || fullscreen;
  const sizeLabel = fullscreen
    ? 'Exit fullscreen'
    : detached
      ? 'Fullscreen'
      : large
        ? 'Fit to window'
        : 'Expand game';
  const toggleFullscreen = () => {
    if (fullscreen) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen().catch(() => {});
  };
  return (
    <dialog
      className={
        'tool-dialog rush-dialog' +
        (large ? ' rush-large' : '') +
        (detached || fullscreen ? ' rush-window' : '')
      }
      data-library={!selected}
      {...surface}
      aria-label="Agent Arcade"
      onKeyDown={(e) => {
        if (e.key !== 'F11' || !document.fullscreenEnabled) return;
        e.preventDefault();
        if (!e.repeat) toggleFullscreen();
      }}
      onCancel={(e) => {
        e.preventDefault();
        void dismiss();
      }}
    >
      <div className="rush-shell">
        <div className="rush-head">
          {selected ? (
            <button
              className="rush-back"
              aria-label="All games"
              data-tip="All games"
              disabled={held}
              onClick={() => {
                sound.stop();
                select('');
              }}
            >
              <ArrowLeft size={16} /> <span>All games</span>
            </button>
          ) : (
            <Gamepad2 size={20} />
          )}
          <strong title={selected?.slot.name}>{selected?.slot.name ?? 'Agent Arcade'}</strong>
          {detached &&
            selected?.slot.game.template === 'bundled' &&
            ['league', 'tokenwild'].includes(selected.slot.game.game) && (
              <small title="Closing this window clears its progress">Temporary saves</small>
            )}
          <ArcadeActivity
            frame={frame}
            review={(revision) => (detached ? review(revision) : void dismiss(() => review(revision)))}
          />
          {!selected && manage && (
            <button
              data-tip="Manage extensions"
              aria-label="Manage extensions"
              disabled={held}
              onClick={() => void dismiss(manage)}
            >
              <Puzzle size={16} />
            </button>
          )}
          {!selected && detach && (
            <button
              data-tip="Pop out Arcade"
              aria-label="Pop out Arcade"
              disabled={held}
              onClick={() => void dismiss(detach)}
            >
              <PictureInPicture2 size={16} />
            </button>
          )}
          {pin && (
            <button
              data-tip="Dock activity"
              aria-label="Dock activity"
              disabled={held}
              onClick={() => void dismiss(() => pin(selected?.slot.id))}
            >
              <PanelBottom size={16} />
            </button>
          )}
          {(!windowed || document.fullscreenEnabled) && (
            <button
              data-tip={sizeLabel}
              aria-label={sizeLabel}
              onClick={windowed ? toggleFullscreen : () => expand(!large)}
            >
              <span className="rush-size" data-grown={fullscreen || (large && !detached)} aria-hidden>
                <Maximize2 size={16} />
                <Minimize2 size={16} />
              </span>
            </button>
          )}
          <button data-tip="Close game" aria-label="Close game" onClick={() => void dismiss()}>
            <X size={18} />
          </button>
        </div>
        <div className="rush-play">
          {error && (
            <div className="rush-error" role="alert">
              {error}
            </div>
          )}
          <div inert={held} key={selected?.key ?? 'library'} className="rush-view">
            <GameBoundary>
              <Suspense fallback={<p role="status">Loading game…</p>}>
                {selected ? (
                  <Play
                    game={selected}
                    settings={{ flight: current, held, sound }}
                    roll={roll}
                    draftVideo={
                      draftVideo && !held && !detached
                        ? (link, id) => void dismiss(() => draftVideo(link, id))
                        : undefined
                    }
                  />
                ) : (
                  <Gallery
                    roll={roll}
                    activity={current}
                    games={games}
                    query={query}
                    search={search}
                    choose={(game) => {
                      if (held) return;
                      select(game.key);
                    }}
                  />
                )}
              </Suspense>
            </GameBoundary>
          </div>
          <div className="rush-curtain rush-required" role="alert" aria-hidden={!held} inert={!held}>
            <WifiOff />
            <h3>Connection lost</h3>
            <p>Waiting for Hive to reconnect.</p>
          </div>
        </div>
      </div>
    </dialog>
  );
}
