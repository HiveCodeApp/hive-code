import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CircleAlert, WifiOff, X, type LucideIcon } from 'lucide-react';
import './chat-notices.css';

const Paused = createContext(false);
const lifetime = 8000;

export function ChatAlerts({ children, inactive }: { children: ReactNode; inactive: boolean }) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [away, setAway] = useState(() => document.hidden || !document.hasFocus());
  useEffect(() => {
    const check = () => setAway(document.hidden || !document.hasFocus());
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    window.addEventListener('blur', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('blur', check);
    };
  }, []);

  // Hold the whole stack while reading so another card can't time out and
  // move a button out from under the pointer or keyboard focus.
  return (
    <div
      className="chat-alerts"
      inert={inactive}
      onPointerEnter={(event) => event.pointerType !== 'touch' && setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
    >
      <Paused value={inactive || hover || focus || away}>{children}</Paused>
    </div>
  );
}

function Countdown({ close, active }: { close: () => void; active: boolean }) {
  const paused = useContext(Paused);
  const [visible, setVisible] = useState(false);
  const ring = useRef<SVGSVGElement>(null);
  const remaining = useRef(lifetime);
  const expire = useEffectEvent(close);
  useEffect(() => {
    // The same error can return before its exit finishes, reusing this ring.
    if (!active || remaining.current === lifetime) return;
    remaining.current = lifetime;
    for (const animation of ring.current!.lastElementChild!.getAnimations()) animation.currentTime = 0;
  }, [active]);
  useEffect(() => {
    // Short windows can scroll. Don't spend a notice's time offscreen.
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.intersectionRatio >= 0.5), {
      threshold: 0.5,
    });
    observer.observe(ring.current!);
    return () => observer.disconnect();
  }, []);
  const running = active && visible && !paused;
  useEffect(() => {
    if (!running) return;
    const start = performance.now();
    const timer = window.setTimeout(expire, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= performance.now() - start;
    };
  }, [running]);
  return (
    <svg className="notice-ring" viewBox="0 0 16 16" aria-hidden ref={ring}>
      <circle cx="8" cy="8" r="6" />
      <circle
        cx="8"
        cy="8"
        r="6"
        pathLength="1"
        strokeDasharray="1"
        style={{ animationDuration: lifetime + 'ms', animationPlayState: running ? 'running' : 'paused' }}
      />
    </svg>
  );
}

// Animate the height of the slot, including its gap, when a notice changes
// from one line to several or back. The card itself keeps its natural size.
function measureNotice(card: HTMLDivElement | null) {
  if (!card) return;
  const slot = card.parentElement!;
  const observer = new ResizeObserver(([entry]) => {
    const height = entry.borderBoxSize[0].blockSize;
    slot.style.setProperty('--slot-height', `calc(${height}px + var(--notice-gap))`);
  });
  observer.observe(card, { box: 'border-box' });
  return () => observer.disconnect();
}

// Only transient notices have a timer. Give replacements their own time to
// read, while repeated snapshots of the same notice keep the existing timer.
export function ChatNotice({
  children,
  icon: Icon = CircleAlert,
  timerKey,
  dismiss,
  dismissLabel = 'Dismiss',
}: {
  children: ReactNode;
  icon?: LucideIcon;
  timerKey?: string;
  dismiss?: () => void;
  dismissLabel?: string;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState<string>();
  const [last, remember] = useState<{ content: ReactNode; timerKey?: string }>();
  const key = children ? timerKey : undefined;
  if (closed && closed !== key) setClosed(undefined);
  const open = !!children && (!key || key !== closed);
  useEffect(() => {
    if (open) {
      remember({ content: children, timerKey });
      return;
    }
    const el = slot.current;
    if (!el) return;
    let current = true;
    void Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(() => {
      if (current) remember(undefined);
    });
    return () => {
      current = false;
    };
  }, [open, children, timerKey]);
  if (!open && !last) return null;
  const timer = open ? timerKey : last?.timerKey;
  const close = () => {
    setClosed(timer);
    dismiss?.();
  };
  return (
    <div className="chat-notice-slot" hidden={!open} inert={!open} ref={slot}>
      <div className="chat-notice" ref={measureNotice}>
        <span className="chat-notice-icon" aria-hidden>
          <Icon size={16} />
        </span>
        {open ? children : last?.content}
        {timer && (
          <button type="button" className="notice-close" aria-label={dismissLabel} onClick={close}>
            <Countdown key={timer} close={close} active={open} />
            <X size={15} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

export function ConnectionNotice({ online }: { online: boolean }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    // Returning to the window pauses commands for a fresh snapshot. Give a
    // healthy connection a moment to answer before announcing a disconnect.
    if (online) {
      setPaused(false);
      return;
    }
    const timer = window.setTimeout(() => setPaused(true), 500);
    return () => window.clearTimeout(timer);
  }, [online]);
  return (
    <ChatNotice icon={WifiOff} timerKey="offline" dismissLabel="Dismiss connection notice">
      {!online && paused && <div role="alert">Disconnected · commands paused</div>}
    </ChatNotice>
  );
}
