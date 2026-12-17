import { ShieldCheck } from 'lucide-react';
import { permissionModes, type PermissionMode } from '../../../packages/contracts/src/index';
import { Dropdown } from './Dropdown';
import { permissionLabels } from './permissionLabels';

const descriptions = {
  ask: 'Ask before commands and file changes',
  edits: 'Auto-approve edits, ask before other actions',
  auto: 'Supported providers approve routine actions; others still ask',
  full: 'Allow commands and edits without prompts',
};
const options = permissionModes.map((value) => ({
  value,
  label: permissionLabels[value],
  description: descriptions[value],
}));

export function PermissionPicker({
  label,
  value,
  change,
  disabled,
  restricted,
  readOnly,
  showLabel,
}: {
  label: string;
  value: PermissionMode;
  change: (mode: PermissionMode) => void;
  disabled: boolean;
  restricted?: boolean;
  readOnly?: boolean;
  showLabel?: boolean;
}) {
  return (
    <Dropdown
      aria-label={label}
      className="permission"
      value={value}
      disabled={disabled || restricted}
      tip={restricted ? 'Tool access limited by this specialist' : descriptions[value]}
      options={readOnly ? [{ value: 'ask', label: 'Read-only' }] : options}
      onChange={(mode) => change(mode as PermissionMode)}
    >
      {showLabel && <span className="mode-label">Mode</span>}
      <ShieldCheck size={15} />
    </Dropdown>
  );
}
