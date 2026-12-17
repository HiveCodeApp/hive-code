import { Brain, Sparkles, Terminal } from 'lucide-react';
import { Mark } from './Mark';
import './chat-activity.css';

const icons = { hive: Mark, thinking: Brain, model: Sparkles, command: Terminal };
const activity = {
  Loading: 'hive',
  Hive: 'hive',
  Thinking: 'thinking',
  Working: 'model',
  Command: 'command',
} as const;
const phases = ['Loading', 'Thinking', 'Working'] as const;

export function ChatActivity({ phase }: { phase?: keyof typeof activity }) {
  const icon = phase && activity[phase];
  const caption = phase === 'Command' || phase === 'Hive' ? 'Working' : phase;
  return (
    <div className="chat-activity" role="status" hidden={!phase} aria-hidden={!phase}>
      {Object.entries(icons).map(([name, Icon]) => (
        <div key={name} hidden={icon !== name} aria-hidden data-icon={name}>
          <Icon size={18} />
        </div>
      ))}
      {phases.map((label) => (
        <span key={label} hidden={label !== caption} aria-hidden={label !== caption}>
          {label}…
        </span>
      ))}
    </div>
  );
}
