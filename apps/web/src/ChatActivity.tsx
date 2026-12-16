import { Mark } from './Mark';
import './chat-activity.css';

const phases = ['Loading', 'Thinking', 'Working'] as const;

export function ChatActivity({ phase }: { phase?: (typeof phases)[number] }) {
  return (
    <div className="chat-activity" role="status" hidden={!phase} aria-hidden={!phase}>
      <Mark />
      {phases.map((label) => (
        <span key={label} hidden={label !== phase} aria-hidden={label !== phase}>
          {label}…
        </span>
      ))}
    </div>
  );
}
