import { useRef, useState } from 'react';
import { ArrowLeft, Copy, Link2, MessageSquarePlus } from 'lucide-react';
import { RuntimeText } from '../../RuntimeCheck';
import { videoSource, rhythmTask } from './task';

export function AgentTask({ draft, close }: { draft?: (url: string) => void; close: () => void }) {
  const [input, change] = useState('');
  const [copied, show] = useState('');
  const instructions = useRef<HTMLTextAreaElement>(null);
  const source = videoSource(input);
  const task = rhythmTask(input);
  async function copy() {
    if (!task) return;
    try {
      await navigator.clipboard.writeText(task);
      show('Copied. Paste in a new chat with your agent.');
    } catch {
      instructions.current?.focus();
      instructions.current?.select();
      show('Copy the selected instructions into a new chat.');
    }
  }

  return (
    <div className="rr-agent">
      <div className="rr-editor-top">
        <button onClick={close} aria-label="Back to videos">
          <ArrowLeft size={18} />
        </button>
        <strong>Map with an agent</strong>
      </div>
      <label className="rr-url">
        <Link2 size={16} />
        <input
          type="url"
          aria-label="Video link"
          autoComplete="off"
          placeholder="Paste a public video link"
          value={input}
          maxLength={2048}
          onChange={(e) => {
            change(e.target.value);
            show('');
          }}
        />
      </label>
      <div className="rr-caption" data-error={!!input && !source} aria-live="polite">
        <RuntimeText
          text={
            !source && input
              ? 'Use a public HTTPS link without credentials or private parameters.'
              : source?.youtube
                ? 'YouTube is a reference. The agent needs a creator-authorized download or local file.'
                : 'Use a video you can download. Your agent will prepare a local copy and a timed map.'
          }
        />
      </div>
      <textarea
        ref={instructions}
        readOnly
        aria-label="Agent instructions"
        value={task ?? ''}
        placeholder="Your instructions will appear here."
      />
      <div className="rr-caption" aria-live="polite">
        <RuntimeText
          text={
            copied ||
            (draft
              ? 'Review and send with a connected agent. The demo can’t download files.'
              : 'Copy the task into a new chat, then add both files here.')
          }
        />
      </div>
      <div className="rr-actions">
        <button
          className={draft ? 'rr-minor' : 'rr-primary'}
          aria-label="Copy instructions"
          data-tip={draft ? 'Copy instructions' : undefined}
          disabled={!task}
          onClick={() => void copy()}
        >
          <Copy size={17} />
          {!draft && 'Copy instructions'}
        </button>
        {draft && (
          <button className="rr-primary" disabled={!source} onClick={() => draft(input)}>
            <MessageSquarePlus size={18} />
            Open draft
          </button>
        )}
      </div>
    </div>
  );
}
