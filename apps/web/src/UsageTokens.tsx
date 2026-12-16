import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { AccountUsage, UsageCounts } from '../../../packages/contracts/src/index.ts';
import { estimateUsage } from '../../../packages/contracts/src/usage-pricing';
import { AgentIcon } from './Accounts';
import { modelName } from './modelName';

const providers = ['claude', 'codex'] as const;
const names = { codex: 'Codex', claude: 'Claude Code' };
const fmt = (n: number) => n.toLocaleString();
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 });
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const dateFormat = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' });
const dayLabel = (s: string) => dateFormat.format(new Date(s + 'T00:00Z'));
const turns = (n: number) => fmt(n) + (n === 1 ? ' turn' : ' turns');
const tokens = (d: UsageCounts) => d.input + d.output;
const share = (part: number, total: number) => (100 * part) / (total || 1) + '%';
function percent(part: number, total: number) {
  if (!total) return '—';
  const result = ((100 * part) / total).toFixed(1);
  if (part && result === '0.0') return '<0.1%';
  if (part < total && result === '100.0') return '>99.9%';
  return result + '%';
}
const empty = () => ({
  input: 0,
  output: 0,
  cached: 0,
  cacheWrite: 0,
  turns: 0,
  cost: 0,
  savings: 0,
  priced: 0,
});
type Totals = ReturnType<typeof empty>;
function add(to: Totals, from: UsageCounts) {
  to.input += from.input;
  to.output += from.output;
  to.cached += from.cached;
  to.cacheWrite += from.cacheWrite ?? 0;
  to.turns += from.turns;
}
function summarize(usage: AccountUsage[], range: number, now: number) {
  const total = empty();
  const byProvider = { codex: empty(), claude: empty() };
  const models = new Map<string, Totals & { model: string; provider: AccountUsage['provider'] }>();
  const series = Array.from({ length: range }, (_, i) => ({
    date: new Date(now - (range - 1 - i) * 86400000).toISOString().slice(0, 10),
    ...empty(),
    codex: 0,
    claude: 0,
  }));
  for (const { provider, days } of usage) {
    for (const day of days) {
      const point = series.find((d) => d.date === day.date);
      if (!point) continue;
      add(total, day);
      add(point, day);
      add(byProvider[provider], day);
      point[provider] += tokens(day);
      // Only named readings with a published price contribute to cost and savings.
      // Token and turn totals above also include the unattributed readings.
      for (const reading of day.models ?? []) {
        const key = provider + ':' + reading.model;
        const item = models.get(key) ?? { ...empty(), provider, model: reading.model };
        add(item, reading);
        models.set(key, item);
        const estimate = estimateUsage(provider, reading.model, reading);
        if (!estimate) continue;
        for (const row of [item, point, byProvider[provider], total]) {
          row.cost += estimate.cost;
          row.savings += estimate.savings;
          row.priced += tokens(reading);
        }
      }
    }
  }
  return { total, byProvider, series, models: [...models.values()] };
}
type Summary = ReturnType<typeof summarize>;

function Estimate({ row, savings = false }: { row: Totals; savings?: boolean }) {
  const label = savings ? 'Estimated API savings on cache reads' : 'Estimated API cost';
  const value = savings ? row.savings : row.cost;
  const partial = row.priced < tokens(row);
  const tip = !row.priced
    ? 'Pricing unavailable'
    : label +
      ' · Standard short context' +
      (partial ? ' · Partial estimate for ' + fmt(row.priced) + ' priced tokens' : '');
  return (
    <span data-tip={tip} aria-label={tip}>
      {!row.priced ? (
        '—'
      ) : (
        <>
          {value > 0 && value < 0.01 ? '<$0.01' : currency.format(value)}
          {partial && <small> partial</small>}
        </>
      )}
    </span>
  );
}

function ProviderSummary({ summary }: { summary: Summary }) {
  const { total, byProvider } = summary;
  return (
    <div className="usage-summary">
      <strong className="token-total" data-tip={fmt(tokens(total)) + ' processed tokens'}>
        {compact.format(tokens(total))}
      </strong>
      <small>{turns(total.turns)}</small>
      {providers.map((provider) => {
        const row = byProvider[provider];
        return (
          <div key={provider} className="provider-count" data-provider={provider}>
            <i />
            <AgentIcon provider={provider} />
            <b>{names[provider]}</b>
            <small>{turns(row.turns)}</small>
            <strong data-tip={fmt(tokens(row)) + ' tokens'}>{compact.format(tokens(row))}</strong>
            <small>
              {percent(tokens(row), tokens(total))} of tokens · <Estimate row={row} />
            </small>
          </div>
        );
      })}
    </div>
  );
}

// Monotone cubic Hermite interpolation on equally spaced dates. Flatten the
// tangent at local extrema so the curve never overshoots or invents activity.
function curve(heights: number[]) {
  const dx = 100 / (heights.length - 1);
  const slopes = heights.slice(1).map((h, i) => h - heights[i]);
  const tangent = heights.map((_, i) => {
    const a = slopes[i - 1] ?? slopes[0],
      b = slopes[i] ?? slopes.at(-1)!;
    return a * b > 0 ? (2 * a * b) / (a + b) : 0;
  });
  const path = heights
    .map((y, i) => {
      if (!i) return 'M0 ' + y;
      return (
        'C' +
        [
          (i - 2 / 3) * dx,
          heights[i - 1] + tangent[i - 1] / 3,
          (i - 1 / 3) * dx,
          y - tangent[i] / 3,
          i * dx,
          y,
        ].join(' ')
      );
    })
    .join(' ');
  // The SVG uses a linear x parameter, so we can sample the identical cubic
  // for the moving dots while reading exact counts from the nearest date.
  function at(x: number) {
    const i = Math.min(Math.floor(x), heights.length - 2);
    const t = x - i,
      u = 1 - t;
    return (
      u * u * ((1 + 2 * t) * heights[i] + t * tangent[i]) +
      t * t * ((1 + 2 * u) * heights[i + 1] - u * tangent[i + 1])
    );
  }
  return { path, at };
}

function DailyChart({ series }: { series: Summary['series'] }) {
  const cursor = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const [index, setIndex] = useState(0);
  const [visible, show] = useState(false);
  const peak = Math.max(...series.flatMap((d) => [d.claude, d.codex]), 1);
  const unit = 10 ** Math.floor(Math.log10(peak / 4));
  const scale = Math.ceil(peak / (4 * unit)) * 4 * unit;
  const lines = providers.map((provider) => ({
    provider,
    ...curve(series.map((d) => 100 - (100 * d[provider]) / scale)),
  }));
  const last = series.length - 1;
  // Pointer travel within one day only moves the existing overlay. React
  // updates the readout when we enter another day or receive new usage.
  function paint(x: number) {
    const style = cursor.current!.style;
    style.setProperty('--x', String(x));
    for (const { provider, at } of lines) style.setProperty('--' + provider, at(x * last) + '%');
  }
  useLayoutEffect(() => {
    if (visible) paint(position.current);
  });
  function move(x: number) {
    position.current = Math.min(1, Math.max(0, x));
    paint(position.current);
    setIndex(Math.round(position.current * last));
    show(true);
  }
  function track(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    move((e.clientX - rect.left) / rect.width);
  }
  return (
    <section className="usage-daily">
      <h3>Daily processed tokens</h3>
      <div
        className="usage-plot"
        role="group"
        aria-label="Daily processed tokens in UTC"
        onPointerMove={track}
        onPointerDown={track}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch') show(false);
        }}
        onPointerCancel={() => show(false)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) show(false);
        }}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="usage-guide" style={{ bottom: i * 25 + '%' }}>
            <small>{compact.format((scale * i) / 4)}</small>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {lines.map(({ provider, path }) => {
            return (
              <g key={provider} data-provider={provider}>
                <path d={path + ' L100 100 H0 Z'} fill="currentColor" fillOpacity=".105" />
                <path
                  d={path}
                  stroke="currentColor"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  fill="none"
                />
              </g>
            );
          })}
        </svg>
        {series.map((d, i) => {
          const x = i / last;
          const split = fmt(d.claude) + ' Claude Code · ' + fmt(d.codex) + ' Codex';
          const detail = [
            dayLabel(d.date),
            turns(d.turns),
            split,
            fmt(d.input) + ' input',
            fmt(d.cached) + ' cached',
            fmt(d.output) + ' output',
          ].join(' · ');
          const step = 100 / last;
          return (
            <button
              key={d.date}
              aria-label={detail}
              style={{
                left: Math.max(0, 100 * x - step / 2) + '%',
                width: (x === 0 || x === 1 ? step / 2 : step) + '%',
              }}
              data-current={visible && i === index}
              onFocus={(e) => {
                if (!e.currentTarget.matches(':active')) move(x);
              }}
              onClick={(e) => {
                if (!e.detail) move(x);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const target =
                    e.key === 'ArrowRight'
                      ? e.currentTarget.nextElementSibling
                      : e.currentTarget.previousElementSibling;
                  if (target instanceof HTMLButtonElement) target.focus();
                }
              }}
            />
          );
        })}
        <div ref={cursor} className="usage-cursor" data-visible={visible} aria-hidden>
          <div className="usage-crosshair">
            {providers.map((provider) => (
              <i key={provider} data-provider={provider} style={{ top: 'var(--' + provider + ')' }} />
            ))}
          </div>
          <div className="daily-detail">
            {series.map((d, i) => (
              <div key={d.date} data-active={i === index}>
                <b>
                  {dayLabel(d.date)} UTC · {turns(d.turns)}
                </b>
                {providers.map((p) => (
                  <span key={p}>
                    {names[p]}
                    <b>{fmt(d[p])}</b>
                  </span>
                ))}
                <span>
                  Input<b>{fmt(d.input)}</b>
                </span>
                <span>
                  Cached<b>{fmt(d.cached)}</b>
                </span>
                <span>
                  Output<b>{fmt(d.output)}</b>
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="usage-axis">
          {[series[0], series[Math.floor((series.length - 1) / 2)], series.at(-1)!].map((d) => (
            <small key={d.date}>{dayLabel(d.date)}</small>
          ))}
        </div>
      </div>
    </section>
  );
}

function TotalsPanel({ total }: { total: Totals }) {
  const uncached = Math.max(0, total.input - total.cached);
  const types = [
    { label: 'Input', n: Math.max(0, uncached - total.cacheWrite) },
    { label: 'Cache read', n: total.cached },
    { label: 'Cache write', n: total.cacheWrite },
    { label: 'Output', n: total.output },
  ];
  return (
    <>
      <section>
        <h3>Totals</h3>
        <div className="usage-totals">
          {[
            { label: 'Processed tokens', n: tokens(total) },
            { label: 'Cached input', n: total.cached },
            { label: 'Uncached input', n: uncached },
            { label: 'Output', n: total.output },
          ].map(({ label, n }) => (
            <div key={label} data-tip={fmt(n) + ' tokens'}>
              <small>{label}</small>
              <strong>{compact.format(n)}</strong>
            </div>
          ))}
          <div>
            <small>Cache savings</small>
            <strong>
              <Estimate row={total} savings />
            </strong>
          </div>
        </div>
      </section>
      <section>
        <h3>Tokens by type</h3>
        <div className="usage-type-bar" aria-hidden>
          {types.map(({ label, n }) => (
            <i
              key={label}
              hidden={!n}
              style={{ flexGrow: n }}
              data-tip={label + ' · ' + fmt(n) + ' tokens'}
            />
          ))}
        </div>
        <div className="usage-types">
          {types.map(({ label, n }) => (
            <span key={label} data-tip={label + ' · ' + fmt(n) + ' tokens'}>
              <i />
              {label} <b>{compact.format(n)}</b>
            </span>
          ))}
        </div>
      </section>
    </>
  );
}

type Change = (update: () => void) => void;
function Breakdown({ summary, change }: { summary: Summary; change: Change }) {
  const [group, setGroup] = useState('Model');
  const [sort, setSort] = useState('Tokens');
  const [descending, descend] = useState(true);
  const { total, models, series } = summary;
  type Row = Totals & { model?: string; provider?: AccountUsage['provider']; date?: string };
  const rows: Row[] = group === 'Model' ? models : series;
  const metric = sort === 'Turns' ? (d: Totals) => d.turns : tokens;
  const ranked = rows
    .filter((d) => tokens(d) || d.turns)
    .sort((a, b) => (descending ? -1 : 1) * (metric(a) - metric(b)));
  const missing: Row = {
    ...empty(),
    input: total.input - models.reduce((n, m) => n + m.input, 0),
    output: total.output - models.reduce((n, m) => n + m.output, 0),
    turns: total.turns - models.reduce((n, m) => n + m.turns, 0),
  };
  function column(name: string) {
    return (
      <th aria-sort={sort === name ? (descending ? 'descending' : 'ascending') : 'none'}>
        <button
          onClick={() =>
            change(() => {
              descend(sort === name ? !descending : true);
              setSort(name);
            })
          }
        >
          {sort === name && (descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
          {name}
        </button>
      </th>
    );
  }
  return (
    <section className="usage-breakdown">
      <div className="usage-heading">
        <h3>Breakdown</h3>
        <div className="segments" role="group" aria-label="Breakdown by">
          {['Model', 'Day'].map((name) => (
            <button key={name} aria-pressed={group === name} onClick={() => change(() => setGroup(name))}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>{group}</th>
            {column('Turns')}
            <th>Est. cost</th>
            <th data-tip={'Share of ' + sort.toLowerCase()}>Share</th>
            {column('Tokens')}
          </tr>
        </thead>
        <tbody>
          {[
            ...ranked,
            ...(group === 'Model' && (tokens(missing) > 0 || missing.turns > 0) ? [missing] : []),
          ].map((row, i) => {
            const provider = row.provider;
            const label = row.model ?? (row.date ? dayLabel(row.date) : 'Model not recorded');
            const explanation =
              row === missing
                ? "These turns predate model tracking. Hive doesn't guess which model was used."
                : undefined;
            const key = row.model ? provider + ':' + row.model : (row.date ?? 'unknown');
            return (
              <tr key={key} data-provider={provider}>
                <td>{row === missing ? '—' : i + 1}</td>
                <td aria-description={explanation}>
                  <span
                    data-tip={row.model ? modelName(row.model) + ' · ' + row.model : (explanation ?? label)}
                  >
                    {provider && <AgentIcon provider={provider} />}
                    <b>{label}</b>
                  </span>
                  <i style={{ width: share(metric(row), metric(total)) }} />
                </td>
                <td>{fmt(row.turns)}</td>
                <td>
                  <Estimate row={row} />
                </td>
                <td>{percent(metric(row), metric(total))}</td>
                <td data-tip={fmt(tokens(row)) + ' tokens'}>{compact.format(tokens(row))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function UsageTokens({
  usage,
  range,
  now,
  change,
}: {
  usage: AccountUsage[];
  range: number;
  now: number;
  change: Change;
}) {
  const summary = summarize(usage, range, now);
  if (!tokens(summary.total)) return <small>No token activity</small>;
  return (
    <div className="usage-tokens">
      <div className="usage-overview">
        <ProviderSummary summary={summary} />
        <DailyChart series={summary.series} />
      </div>
      <TotalsPanel total={summary.total} />
      <Breakdown summary={summary} change={change} />
    </div>
  );
}
