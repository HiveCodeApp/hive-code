import type { AccountUsage, UsageCounts } from './index.ts';

// Standard text rates in USD per million tokens, checked 2026-12-14.
// https://developers.openai.com/api/docs/pricing and the linked model pages
// https://platform.claude.com/docs/en/about-claude/pricing
// Daily aggregates cannot identify premium tiers or per-request context thresholds.
type Rate = [input: number, output: number, cacheRead: number];
const rates = new Map<string, Rate>([
  ['gpt-6.3-astra', [8, 40, 0.4]],
  ['gpt-6.2-astra', [8, 40, 0.4]],
  ['gpt-6-astra', [10, 50, 1]],
  ['gpt-6.2-sol', [2, 10, 0.1]],
  ['gpt-6.1-sol', [2, 10, 0.1]],
  ['gpt-6-sol', [2, 10, 0.2]],
  ['gpt-6.1-terra', [1, 5, 0.05]],
  ['gpt-6-luna', [0.1, 0.5, 0.01]],
  ['gpt-5.5', [5, 30, 0.5]],
  ['gpt-5.4', [2.5, 15, 0.25]],
  ['gpt-5.4-mini', [0.75, 4.5, 0.075]],
  ['gpt-5.3-codex', [1.75, 14, 0.175]],
  ['gpt-5.2-codex', [1.75, 14, 0.175]],
  ['gpt-5.2', [1.75, 14, 0.175]],
  ['claude-fable-5-2', [8, 40, 0.2]],
  ['claude-fable-5-1', [10, 50, 0.25]],
  ['claude-fable-5', [10, 50, 1]],
  ['claude-mythos-5-2', [8, 40, 0.2]],
  ['claude-mythos-5-1', [10, 50, 0.25]],
  ['claude-mythos-5', [10, 50, 1]],
  ['claude-opus-5-5', [4, 20, 0.2]],
  ['claude-opus-5', [5, 25, 0.5]],
  ['claude-opus-4-8', [5, 25, 0.5]],
  ['claude-opus-4-7', [5, 25, 0.5]],
  ['claude-opus-4-6', [5, 25, 0.5]],
  ['claude-opus-4-5', [5, 25, 0.5]],
  ['claude-opus-4-1', [15, 75, 1.5]],
  ['claude-opus-4', [15, 75, 1.5]],
  ['claude-sonnet-5-5', [2, 10, 0.1]],
  ['claude-sonnet-5', [2, 10, 0.2]],
  ['claude-sonnet-4-6', [3, 15, 0.3]],
  ['claude-sonnet-4-5', [3, 15, 0.3]],
  ['claude-sonnet-4', [3, 15, 0.3]],
  ['claude-haiku-5-5', [0.1, 0.5, 0.01]],
  ['claude-haiku-4-5', [1, 5, 0.1]],
]);

/** API equivalent only. Never infer a price from a family alias or an unknown model. */
export function estimateUsage(provider: AccountUsage['provider'], model: string, counts: UsageCounts) {
  const id = model.toLowerCase().replace(/-\d{4}-?\d{2}-?\d{2}$/, '');
  if (!id.startsWith(provider === 'codex' ? 'gpt-' : 'claude-')) return;
  const rate = rates.get(id);
  if (!rate) return;
  const [inputRate, outputRate, readRate] = rate;
  const { input, output, cached, cacheWrite = 0, cacheWrite1h = 0 } = counts;
  const ordinary = input - cached - cacheWrite;
  if (ordinary < 0 || cacheWrite1h > cacheWrite) return;
  // Short writes cost 1.25x input. Claude's explicitly reported 1h writes cost 2x.
  const writes = (cacheWrite - cacheWrite1h) * 1.25 + cacheWrite1h * 2;
  return {
    cost: ((ordinary + writes) * inputRate + output * outputRate + cached * readRate) / 1e6,
    savings: (cached * (inputRate - readRate)) / 1e6,
  };
}
