import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Menu, PanelLeft } from 'lucide-react';

const minimum = 240;
const initial = 263;
const maximum = () => Math.max(minimum, Math.min(520, window.innerWidth - 560));
const mobile = matchMedia('(max-width: 800px)');

function preference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: number | boolean) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Keep resizing available when browser storage is disabled.
  }
}

export function useSidebarLayout() {
  const [collapsed, collapse] = useState(() => preference('hive.sidebar.collapsed') === 'true');
  const [narrow, setNarrow] = useState(mobile.matches);
  const [menu, showMenu] = useState(false);
  useEffect(() => {
    function changed() {
      setNarrow(mobile.matches);
      showMenu(false);
    }
    mobile.addEventListener('change', changed);
    return () => mobile.removeEventListener('change', changed);
  }, []);
  useEffect(() => save('hive.sidebar.collapsed', collapsed), [collapsed]);
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  const toggle = narrow ? (
    <button className="mobile icon" onClick={() => showMenu(true)} aria-label="Threads">
      <Menu size={19} />
    </button>
  ) : (
    <button
      className="icon"
      aria-controls="thread-sidebar"
      aria-expanded={!collapsed}
      aria-label={label}
      data-tip={label}
      onClick={() => collapse((value) => !value)}
    >
      <PanelLeft size={18} />
    </button>
  );
  return {
    menu,
    showMenu,
    collapsed: !narrow && collapsed,
    toggle,
    reveal: () => (narrow ? showMenu(true) : collapse(false)),
  };
}

export function usePanelWidth(
  key: string,
  initial: number,
  minimum: number,
  limit: number,
  direction: 1 | -1,
) {
  const [preferred, resize] = useState(() => Math.max(minimum, Number(preference(key)) || initial));
  const width = Math.min(preferred, limit);
  const drag = useRef(0);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!dragging) save(key, preferred);
  }, [key, preferred, dragging]);
  const adjust = (value: number) => resize(Math.max(minimum, Math.min(limit, Math.round(value))));
  const divider = (controls: string, label: string, inert = false) => (
    <div
      className="sidebar-resize"
      role="separator"
      aria-orientation="vertical"
      aria-controls={controls}
      aria-label={label}
      inert={inert}
      aria-valuemin={minimum}
      aria-valuemax={limit}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = direction * event.clientX - width;
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          adjust(direction * event.clientX - drag.current);
      }}
      onLostPointerCapture={() => setDragging(false)}
      onDoubleClick={() => adjust(initial)}
      onKeyDown={(event) => {
        switch (event.key) {
          case 'ArrowLeft':
            adjust(width - direction * 10);
            break;
          case 'ArrowRight':
            adjust(width + direction * 10);
            break;
          case 'Home':
            adjust(minimum);
            break;
          case 'End':
            adjust(limit);
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
    />
  );
  return { width, divider };
}

export function Sidebar({
  children,
  collapsed,
  menu,
  inert,
}: {
  children: ReactNode;
  collapsed: boolean;
  menu: boolean;
  inert: boolean | undefined;
}) {
  const [limit, setLimit] = useState(maximum);
  useEffect(() => {
    const update = () => setLimit(maximum());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const { width, divider } = usePanelWidth('hive.sidebar.width', initial, minimum, limit, 1);
  return (
    <>
      <aside
        id="thread-sidebar"
        className={menu ? 'open' : collapsed ? 'collapsed' : ''}
        inert={inert || collapsed}
        style={{ width: mobile.matches ? undefined : width, marginLeft: collapsed ? -width : 0 }}
      >
        {children}
      </aside>
      {divider('thread-sidebar', 'Resize sidebar', inert || collapsed)}
    </>
  );
}
