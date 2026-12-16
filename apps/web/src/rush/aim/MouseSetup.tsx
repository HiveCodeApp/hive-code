import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronUp, Mouse, X } from 'lucide-react';
import { hasRawMouseSetting } from '../pointer';
import type { Match } from './play';
import { mouseScale, validMouse } from './sensitivity';

function draft({ mouse, raw }: Match) {
  return {
    raw,
    sensitivity: String(mouse.sensitivity),
    dpi: String(mouse.dpi),
    separate: !!mouse.hiveDpi,
    hiveDpi: String(mouse.hiveDpi ?? mouse.dpi),
  };
}

export function MouseSetup({ match, held, update }: { match: Match; held: boolean; update: () => void }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [edit, set] = useState(() => draft(match));
  const settings = {
    sensitivity: Number(edit.sensitivity),
    dpi: Number(edit.dpi),
    hiveDpi: edit.separate ? Number(edit.hiveDpi) : undefined,
  };
  const valid = validMouse(settings);
  const scale = valid ? mouseScale(settings) : undefined;
  const direct = match.active && match.direct;
  useLayoutEffect(() => {
    if (held || match.active) form.current?.hidePopover();
  }, [held, match.active]);

  return (
    <>
      <button
        ref={trigger}
        className="aim-mouse"
        popoverTarget={id}
        aria-haspopup="dialog"
        disabled={match.active}
      >
        <Mouse size={15} />
        <span>
          <span aria-hidden={direct}>
            Valorant sens <b>{match.raw ? match.mouse.sensitivity : 'Off'}</b>
          </span>
          <span aria-hidden={!direct}>Direct aim</span>
        </span>
        <ChevronUp size={14} />
      </button>
      <form
        ref={form}
        id={id}
        role="dialog"
        aria-label="Valorant sensitivity"
        className="aim-settings"
        popover="auto"
        onBeforeToggle={(event) => {
          if (event.newState === 'open') set(draft(match));
        }}
        onToggle={(event) => {
          if (event.newState === 'open') event.currentTarget.querySelector('input')?.select();
        }}
        onKeyDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid) return;
          match.setMouse(settings, edit.raw);
          update();
          event.currentTarget.hidePopover();
          trigger.current?.focus();
        }}
      >
        <div className="aim-setting-row">
          <strong>Valorant sensitivity</strong>
          <button
            type="button"
            aria-label="Close sensitivity settings"
            popoverTarget={id}
            popoverTargetAction="hide"
          >
            <X size={16} />
          </button>
        </div>
        <div className="aim-setting-row">
          <label>
            In-game sensitivity
            <input
              required
              type="number"
              min="0.01"
              max="10"
              step="any"
              value={edit.sensitivity}
              onChange={(e) => set({ ...edit, sensitivity: e.target.value })}
            />
          </label>
          <label>
            Valorant DPI
            <input
              required
              type="number"
              min="1"
              max="100000"
              value={edit.dpi}
              onChange={(e) => set({ ...edit, dpi: e.target.value })}
            />
          </label>
        </div>
        <div className="aim-setting-row">
          <label className="aim-link-dpi">
            <input
              type="checkbox"
              checked={edit.separate}
              onChange={(e) => set({ ...edit, separate: e.target.checked, hiveDpi: edit.dpi })}
            />
            Different DPI in Hive
          </label>
          <input
            aria-label="Hive mouse DPI"
            required
            type="number"
            min="1"
            max="100000"
            disabled={!edit.separate}
            value={edit.separate ? edit.hiveDpi : edit.dpi}
            onChange={(e) => set({ ...edit, hiveDpi: e.target.value })}
          />
        </div>
        <output>
          {scale ? Number(scale.edpi.toFixed(3)) : '—'} eDPI <span>·</span>{' '}
          {scale?.cmPerTurn.toFixed(2) ?? '—'} cm/360°
        </output>
        {hasRawMouseSetting ? (
          <>
            <div className="aim-setting-row">
              <label className="aim-link-dpi">
                <input
                  type="checkbox"
                  checked={edit.raw}
                  onChange={(e) => set({ ...edit, raw: e.target.checked })}
                />
                Raw mouse input
              </label>
            </div>
            <p>
              Raw input uses your Valorant sensitivity during drills. Press P or Esc to release the mouse.
            </p>
          </>
        ) : (
          <p>Use your mouse’s actual DPI. Turn distance assumes raw mouse input.</p>
        )}
        <button className="aim-apply" disabled={!valid}>
          Apply settings
        </button>
      </form>
    </>
  );
}
