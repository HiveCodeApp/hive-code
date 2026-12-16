import { accountLabel } from './accountLabel';
import { Leaf, Sun, Moon, Cloud, Shell, Cat, Bird, Gem, Fish, Rocket, Mountain, Flower2 } from 'lucide-react';
import type { Account } from '../../../packages/contracts/src/index.ts';

const icons = [Leaf, Sun, Moon, Cloud, Shell, Cat, Bird, Gem, Fish, Rocket, Mountain, Flower2];
// The randomly assigned account UUID keeps the same badge through restarts.
export function AccountIcon({ account }: { account: Account }) {
  const seed = parseInt(account.id.slice(0, 8), 16);
  const Icon = icons[seed % icons.length];
  const hue = Math.floor(seed / icons.length) % 360;
  return (
    <span
      aria-hidden
      className="account-badge"
      data-tip={[accountLabel(account), account.email].filter(Boolean).join(' · ')}
      style={{ color: 'hsl(' + hue + ' 43% 30%)', background: 'hsl(' + hue + ' 54% 91%)' }}
    >
      <Icon size={14} strokeWidth={2} />
    </span>
  );
}
