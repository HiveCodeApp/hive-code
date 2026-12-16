import { jobFor, builders, duration, remaining, timeLabel } from './construction.js';
import { order } from './catalogOrder.js';
import { B, info, limit, maxLevel, category, stats, resource } from './engine.js';
import { icon } from './art.js';

export const mini = (k, l = 1) =>
  '<span class="modelMini" aria-hidden="true" style="background-position:' +
  ((l - 1) * 100) / 7 +
  '% ' +
  (order.indexOf(k) * 100) / (order.length - 1) +
  '%"></span>';
export const cap = (k) => (k === 'core' ? 7 : category(k) === 'decor' ? 3 : 8);
export const affordable = (g, d) =>
  d.cost.tokens <= g.tokens && d.cost.energy <= g.energy && d.requiredStars <= stats(g).stars;
export const matching = (g, b) =>
  g.buildings.filter((v) => v.type === b.type && v.level === b.level && !jobFor(g, v.id));
const tabs = {
  all: 'All',
  defense: 'Defense',
  trap: 'Traps',
  farm: 'Farms',
  storage: 'Storage',
  decor: 'Decor',
  base: 'Base',
  up: 'Upgrades',
};
const hints = {
  coil: 'Chains to 3 targets',
  frost: 'Slows a group',
  prism: 'Builds to 2.5× damage',
  relay: 'Repairs buildings',
  spark: 'Area damage',
  snare: 'Slows for 3.5s',
  cachetrap: 'Stuns for 1.4s',
  echo: 'Halves attack damage',
  turret: 'Single target',
  pulse: 'Area damage',
  wall: 'Drag to draw a row',
  beacon: 'Glowing lantern',
  grove: 'Miniature garden',
  statue: 'Village monument',
  flag: 'Flying banner',
  path: 'Drag to pave a row',
  pond: 'Water garden',
};
export function builder(g, { btn, button, money, cost, show, undoButton }) {
  let tab = 'all',
    view = null,
    returnTo = false,
    scroll = 0,
    upgradeList = [];
  const owned = (k) => g.buildings.filter((b) => b.type === k).sort((a, b) => a.level - b.level);
  const quote = (d) =>
    d.requiredStars > stats(g).stars ? money('star', d.requiredStars) + ' required' : cost(d.cost);
  const resources = () => money('tokens', g.tokens) + money('energy', g.energy);
  function card(k) {
    const all = owned(k),
      b = all.find((t) => !jobFor(g, t.id) && t.level < maxLevel(g, t)) || all[0],
      n = all.length,
      max = limit(g, k),
      up = tab === 'up';
    const job = b && jobFor(g, b.id),
      ready = up && !job && b.level < maxLevel(g, b);
    const d = info(g, k, up ? b.level + Number(ready) : 1),
      locked = !max,
      capped = n >= max;
    const level = up ? b.level + Number(ready) : capped && b ? b.level : 1;
    const action = up
      ? job
        ? 'builders'
        : ready
          ? 'quick:' + b.id
          : 'book:' + k
      : locked
        ? 'book:' + k
        : capped
          ? 'locate:' + b.id
          : 'blueprint:' + k;
    const price = up
      ? job
        ? icon('builder') + 'Working'
        : ready
          ? quote(d)
          : 'Upgraded ✓'
      : locked
        ? 'Core Lv. ' + B[k].unlock
        : capped
          ? 'Manage'
          : cost(d.cost);
    const tag = up
      ? 'Lv. ' + b.level + (ready ? ' → ' + level : '')
      : !max
        ? 'Lv. ' + B[k].unlock
        : n + ' / ' + max;
    const brief = up
      ? job
        ? 'Level ' + (b.level + 1) + ' in progress'
        : d.detail
      : hints[k] || (d.rate ? d.rate + ' ' + resource(k) + '/min' : d.detail);
    const inside =
      '<span class="planStage"><span class="stock">' +
      tag +
      '</span>' +
      mini(k, level) +
      (ready ? '<b class="upgradeTime">' + icon('clock') + timeLabel(duration([b])) + '</b>' : '') +
      '</span>' +
      '<b>' +
      B[k].name +
      '</b><small>' +
      brief +
      '</small><span class="planPrice outline">' +
      price +
      '</span>';
    const cls = up || !capped ? (affordable(g, d) ? 'canPay' : 'short') : locked ? 'later' : 'manage';
    return (
      '<div class="plan ' +
      category(k) +
      ' ' +
      cls +
      '">' +
      button(
        action,
        inside,
        'planFace',
        (up ? (ready ? 'Upgrade ' : 'View ') : locked ? 'Preview ' : capped ? 'Manage ' : 'Build ') +
          B[k].name,
      ) +
      button('book:' + k, 'i', 'bookInfo', 'View all levels of ' + B[k].name) +
      '</div>'
    );
  }
  function build(next) {
    const changed = next && tab !== next;
    if (next) tab = next;
    const rank = (k) => (!limit(g, k) ? 2 : owned(k).length >= limit(g, k) ? 1 : 0);
    const upgrades = order.filter((k) => {
      const b = owned(k)[0];
      return b && b.level < maxLevel(g, b);
    });
    const returning = document.querySelector('dialog[open][data-page=tiers]');
    const fresh = changed || (!document.querySelector('dialog[open][data-page=build]') && !returning);
    if (tab === 'up' && fresh) upgradeList = [];
    const available = upgrades.sort(
      (a, b) =>
        Number(affordable(g, info(g, b, owned(b)[0].level + 1))) -
        Number(affordable(g, info(g, a, owned(a)[0].level + 1))),
    );
    // A second tap must never land on a different purchase after a card disappears.
    upgradeList = [...new Set([...upgradeList.filter((k) => owned(k).length), ...available])];
    const list =
      tab === 'up'
        ? upgradeList
        : order.filter((k) => tab === 'all' || category(k) === tab).sort((a, b) => rank(a) - rank(b));
    const nav = Object.entries(tabs)
      .map(([key, label]) =>
        button(
          'catalog:' + key,
          label + (key === 'up' ? ' · ' + upgrades.length : ''),
          tab === key ? 'here' : '',
        ),
      )
      .join('');
    const tip =
      tab === 'up'
        ? 'Tap to assign a builder. Open ⓘ for group upgrades.'
        : tab === 'trap'
          ? 'Hidden from raiders. Each fires once per battle and resets for free.'
          : tab === 'decor'
            ? 'Cosmetic only. Bots can walk through decorations.'
            : 'Choose a design, then tap open ground. Use ⓘ to compare levels.';
    show(
      'build',
      'Build',
      '<nav class="planTabs">' +
        nav +
        '</nav><div class="planTip">' +
        tip +
        '</div><div class="plans">' +
        list.map(card).join('') +
        '</div>' +
        (!list.length ? '<p>All caught up. Upgrade the Model Core to unlock higher levels.</p>' : ''),
      resources() +
        (tab === 'up'
          ? btn('builders', icon('builder') + (builders(g) - (g.jobs?.length || 0)) + ' free', 'orange')
          : undoButton()) +
        btn('zones', 'Coverage', 'slate') +
        btn('layouts', 'Layouts', 'purple'),
    );
    if (changed || returning) document.querySelector('#modal .scroll').scrollTop = changed ? 0 : scroll;
  }
  function tiers(k, id, fromBuild) {
    if (fromBuild && document.querySelector('dialog[open][data-page=build]'))
      scroll = document.querySelector('#modal .scroll').scrollTop;
    view = { k, id };
    returnTo = fromBuild;
    const all = owned(k),
      b =
        all.find((t) => t.id === id) ||
        all.find((t) => !jobFor(g, t.id) && t.level < maxLevel(g, t)) ||
        all[0],
      type = category(k),
      max = limit(g, k),
      limitNow = maxLevel(g, { type: k });
    const upgrade = b && b.level < limitNow ? info(g, k, b.level + 1) : null;
    const cards = Array.from({ length: cap(k) }, (_, i) => {
      const l = i + 1,
        d = info(g, k, l),
        current = b?.level === l,
        next = !!upgrade && l === b.level + 1;
      const tag = current
        ? 'Owned'
        : d.requiredStars > stats(g).stars
          ? d.requiredStars + ' ★'
          : next
            ? 'Next'
            : l > limitNow || !max
              ? 'Core ' + Math.max(B[k].unlock, l - 1)
              : '';
      return (
        '<div class="tier ' +
        (current ? 'owned' : next ? 'next' : '') +
        '"><div class="planStage"><span class="stock">Lv. ' +
        l +
        '</span>' +
        mini(k, l) +
        (tag ? '<b class="mark">' + tag + '</b>' : '') +
        '</div>' +
        '<small>' +
        d.detail +
        (type === 'trap' || type === 'decor' || k === 'wall' ? '' : ' · ' + d.hp + ' HP') +
        '</small><div>' +
        (k === 'core' && l === 1 ? 'Starter' : cost(d.cost)) +
        '</div></div>'
      );
    }).join('');
    const details =
      '<div class="tierDesc">' +
      icon(k) +
      '<div><h3>' +
      B[k].size +
      ' × ' +
      B[k].size +
      ' · ' +
      tabs[type] +
      '</h3>' +
      B[k].desc +
      (type === 'trap' ? ' The burst extends 0.8 tiles beyond the trigger.' : '') +
      '</div></div>';
    let controls = fromBuild ? btn('build', 'Back', 'slate') : '';
    if (all.length < max) controls += btn('blueprint:' + k, 'Build ' + cost(info(g, k).cost), 'orange');
    if (b && jobFor(g, b.id)) controls += btn('builders', icon('builder') + 'Working', 'orange');
    else if (upgrade) {
      controls += btn(
        'quick:' + b.id,
        icon('clock') + timeLabel(duration([b])) + ' ' + quote(upgrade),
        'teal',
      );
      const n = matching(g, b).length;
      if (n > 1)
        controls += btn(
          'bulk:' + b.id,
          'All ' +
            n +
            ' · ' +
            timeLabel(duration(matching(g, b))) +
            ' ' +
            cost({ tokens: n * upgrade.cost.tokens, energy: n * upgrade.cost.energy }),
          'purple',
          'Upgrade all ' + n + ' at level ' + b.level,
        );
    }
    if (b && fromBuild) controls += btn('locate:' + b.id, 'Select', 'slate');
    show(
      'tiers',
      B[k].name,
      details + '<div class="plans levels ' + type + '">' + cards + '</div>',
      controls || btn('close', 'Done'),
    );
  }
  return { build, tiers, refresh: () => tiers(view.k, view.id, returnTo) };
}
