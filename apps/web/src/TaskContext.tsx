import { BookOpenText } from 'lucide-react';
import type { Command } from '../../../packages/contracts/src/index.ts';
import type { ModelOption } from '../../../packages/contracts/src/index.ts';
import type { ProfileCard } from '../../../packages/contracts/src/personal.ts';
import { specialistOptions } from './personal';
import { Dropdown } from './Dropdown';
import './project-context.css';

export type ContextChoice = Extract<Command, { kind: 'create' }>['contextChoice'];

export function TaskContext({
  value,
  change,
  disabled,
  conflict,
  profiles = [],
  profile,
  select,
  accountId,
  models,
  team = false,
}: {
  profiles?: ProfileCard[];
  profile?: ProfileCard;
  select?: (profile?: ProfileCard) => void;
  accountId?: string;
  models?: ModelOption[];
  team?: boolean;
  value: ContextChoice;
  change: (choice: ContextChoice) => void;
  disabled: boolean;
  conflict: boolean;
}) {
  return (
    <Dropdown
      aria-label="Project context for this chat"
      tip={
        profile
          ? profile.name + ' · Local'
          : value === 'none'
            ? 'Skip notes, overview, memory and specialist · Local'
            : value === 'notes'
              ? 'Skip specialist · Local'
              : 'Project context for this chat'
      }
      className={'task-context' + (value || profile ? ' lit' : '')}
      value={profile?.id ?? value ?? 'default'}
      disabled={disabled}
      onChange={(v) => {
        select?.(profiles.find((p) => p.id === v));
        change(v === 'notes' || v === 'none' ? v : undefined);
      }}
      options={[
        {
          value: 'default',
          label: 'Use project settings',
          description: 'Follow Settings → Project context.',
        },
        {
          value: 'notes',
          label: 'Skip specialist',
          description: 'Keep enabled notes and project overview. Runs here.',
          disabled: conflict || team,
        },
        {
          value: 'none',
          label: 'Skip project context',
          description: 'Omit notes, overview, memory and specialist. Runs here.',
          disabled: conflict || team,
        },
        { heading: 'Saved specialists', options: specialistOptions(profiles, accountId, models) },
      ]}
    >
      <BookOpenText size={16} aria-hidden />
    </Dropdown>
  );
}
