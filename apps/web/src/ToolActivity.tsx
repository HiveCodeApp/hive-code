import {
  ChevronRight,
  FilePenLine,
  FileText,
  Globe,
  Plug,
  Search,
  ShieldX,
  Terminal,
  Wrench,
} from 'lucide-react';
import { AgentIcon } from './Accounts';
import { ModelTag } from './ModelTag';
import type { ToolGroup } from './groupToolActivity';

const tools = {
  declined: [ShieldX, 'request declined', 'requests declined'],
  command: [Terminal, 'command', 'commands'],
  edit: [FilePenLine, 'file edit', 'file edits'],
  read: [FileText, 'file read', 'file reads'],
  web: [Globe, 'web search', 'web searches'],
  search: [Search, 'search', 'searches'],
  mcp: [Plug, 'MCP call', 'MCP calls'],
  agent: [null, 'subagent call', 'subagent calls'],
  tool: [Wrench, 'tool call', 'tool calls'],
} as const;

export function ToolActivity({ group }: { group: ToolGroup }) {
  const { kind, provider, calls, exits, denied, events, model } = group;
  const [Icon, singular, plural] = tools[kind];
  return (
    <details
      className="tool-activity"
      onToggle={({ currentTarget }) => {
        if (currentTarget.open) currentTarget.scrollIntoView({ block: 'nearest' });
      }}
    >
      <summary>
        {Icon ? <Icon size={16} aria-hidden /> : <AgentIcon provider={provider} />}
        <span>
          {kind === 'command' && calls > 0 && exits === calls && !denied && 'Ran '}
          {calls ? `${calls} ${calls === 1 ? singular : plural}` : 'Command activity'}
          {denied > 0 && <span className="tool-issue"> · {denied} denied</span>}
        </span>
        {model && calls > 0 && kind !== 'declined' && <ModelTag model={model} />}
        <ChevronRight className="tool-chevron" size={14} aria-hidden />
      </summary>
      <div className="tool-events">
        {events.map(({ message, receipt }) => (
          <div key={message.id} className={receipt ? 'tool-receipt' : undefined}>
            {model && !receipt && kind !== 'declined' && <ModelTag model={model} />}
            {message.text.replace(/^\[sub-agent\] /, '')}
          </div>
        ))}
      </div>
    </details>
  );
}
