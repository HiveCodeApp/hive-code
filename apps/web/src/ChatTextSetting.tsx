import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { Dropdown } from './Dropdown';
import { Mark } from './Mark';
import { RuntimeText } from './RuntimeCheck';

const fonts = [
  { value: 'inter', label: 'Inter', fontFamily: 'var(--sans)' },
  { value: 'system', label: 'System sans', fontFamily: 'system-ui, sans-serif' },
  { value: 'serif', label: 'Serif', fontFamily: 'Georgia, Cambria, serif' },
  { value: 'mono', label: 'JetBrains Mono', fontFamily: 'var(--mono)' },
];
const storageKey = 'hive.chatText';
const defaults = { font: 'inter', size: 14 };
const minSize = 12;
const maxSize = 24;
export type ChatText = { font: string; size: number };

export function readChatText(): ChatText {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (
      fonts.some((font) => font.value === saved?.font) &&
      Number.isInteger(saved.size) &&
      saved.size >= minSize &&
      saved.size <= maxSize
    )
      return { font: saved.font, size: saved.size };
  } catch {
    // A damaged preference shouldn't prevent opening a chat.
  }
  return defaults;
}

export function chatTextStyle({ font, size }: ChatText) {
  return {
    '--chat-font': fonts.find((option) => option.value === font)?.fontFamily,
    '--chat-size': size + 'px',
  } as CSSProperties;
}

function Sample() {
  return (
    <>
      <div className="sample-question">What changed?</div>
      <div className="by">
        <Mark /> Hive
      </div>
      I fixed <strong>3 broken links</strong> in <code>README.md</code>.
    </>
  );
}

// Wraps can add or remove a whole line in one frame. Size the preview to the
// incoming sample only, so its border and the text below move together.
function measureSample(sample: HTMLDivElement | null) {
  if (!sample) return;
  const preview = sample.parentElement!;
  const observer = new ResizeObserver(([entry]) => {
    if (entry.contentRect.height) preview.style.height = entry.contentRect.height + 'px';
  });
  observer.observe(sample);
  return () => observer.disconnect();
}

export function ChatTextSetting({ value, change }: { value: ChatText; change: (next: ChatText) => void }) {
  const [failed, setFailed] = useState(false);
  const [outgoing, setOutgoing] = useState<ChatText>();
  function save(next: ChatText) {
    if (value.font !== next.font && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      setOutgoing(value);
    change(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <div className="chat-text-setting">
      <label className="setting-line">
        <b>Chat font</b>
        <Dropdown
          aria-label="Chat font"
          className="chat-font"
          value={value.font}
          options={fonts}
          onChange={(font) => save({ ...value, font })}
        />
      </label>
      <div className="setting-line">
        <b>Font size</b>
        <div className="segments" role="group" aria-label="Chat font size">
          <button
            aria-label="Decrease chat font size"
            disabled={value.size <= minSize}
            onClick={() => save({ ...value, size: value.size - 1 })}
          >
            <Minus size={15} />
          </button>
          <output aria-label="Chat font size">
            <RuntimeText text={value.size + ' px'} />
          </output>
          <button
            aria-label="Increase chat font size"
            disabled={value.size >= maxSize}
            onClick={() => save({ ...value, size: value.size + 1 })}
          >
            <Plus size={15} />
          </button>
        </div>
      </div>
      <div className="setting-line preview-label">
        Preview
        <button
          aria-label="Reset chat font and size"
          disabled={value.font === defaults.font && value.size === defaults.size}
          onClick={() => save(defaults)}
        >
          <RotateCcw size={14} /> Reset
        </button>
      </div>
      <div className="chat-preview" role="group" aria-label="Chat preview">
        {outgoing && (
          <div
            className="chat-sample"
            aria-hidden
            style={chatTextStyle(outgoing)}
            onAnimationEnd={() => setOutgoing(undefined)}
          >
            <Sample />
          </div>
        )}
        <div className="chat-sample" key={value.font} ref={measureSample}>
          <Sample />
        </div>
      </div>
      <small>Applies to messages and drafts on this device.</small>
      <div className="save-feedback">
        <small role="alert" hidden={!failed}>
          Couldn’t save your chat font on this device. Changes will last until you reload.
        </small>
      </div>
    </div>
  );
}
