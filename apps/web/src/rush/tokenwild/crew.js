import { B, stats } from './engine.js';
import { jobFor, builders, duration, remaining, timeLabel } from './construction.js';
import { mini } from './builder.js';
import { icon } from './art.js';
export const nameOf = (g, j) =>
  (j.ids.length > 1 ? j.ids.length + ' × ' : '') + B[g.buildings.find((b) => b.id === j.ids[0]).type].name;
const timer = (j) => '<span data-countdown="' + j.ids[0] + '">' + timeLabel(remaining(j)) + '</span>';
export function updateClocks(g) {
  for (const elem of document.querySelectorAll('[data-countdown]')) {
    const job = jobFor(g, +elem.dataset.countdown);
    if (!job) continue;
    const time = timeLabel(remaining(job));
    if (elem.textContent !== time) elem.textContent = time;
  }
  for (const bar of document.querySelectorAll('[data-progress]')) {
    const j = jobFor(g, +bar.dataset.progress);
    if (j)
      bar.style.width =
        100 * Math.min(1, Math.max(0, (Date.now() - j.start) / Math.max(1, j.end - j.start))) + '%';
  }
}
export function crewUI(g, { btn, button, show }) {
  function status() {
    const n = builders(g),
      free = n - g.jobs.length,
      first = [...g.jobs].sort((a, b) => a.end - b.end)[0];
    return button(
      'builders',
      icon('builder') +
        '<div><b>' +
        free +
        '/' +
        n +
        ' free</b><small>' +
        (first ? timer(first) : 'Builders') +
        '</small></div>',
      'crewPill ' + (free ? '' : 'busy'),
      'Builders and project times',
    );
  }
  function menu() {
    const n = builders(g);
    const projects = g.jobs
      .map((j) => {
        const id = j.ids[0],
          b = g.buildings.find((v) => v.id === id);
        return (
          '<div class="card jobCard">' +
          mini(b.type, b.level + 1) +
          '<div class="grow"><h3>' +
          nameOf(g, j) +
          '</h3><small>' +
          (j.ids.length > 1 ? 'Group upgrade' : 'Lv. ' + b.level + ' → ' + (b.level + 1)) +
          ' · ' +
          timer(j) +
          '</small><div class="jobProgress"><i data-progress="' +
          id +
          '"></i></div></div><div class="row">' +
          btn('locate:' + id, 'View', 'teal') +
          btn('stopJob:' + id, 'Cancel', 'slate') +
          '</div></div>'
        );
      })
      .join('');
    const idle = Array.from(
      { length: n - g.jobs.length },
      () =>
        '<div class="card jobCard idle">' +
        icon('builder') +
        '<div class="grow"><h3>Builder available</h3><small>Ready for a new project</small></div>' +
        btn('catalog:up', 'Assign', 'orange') +
        '</div>',
    ).join('');
    const core = stats(g).level;
    show(
      'builders',
      'Builders · ' + (n - g.jobs.length) + '/' + n + ' free',
      '<div class="list"><p class="lead">Buildings keep working at their current level during upgrades. Builders keep working while the game is closed.</p>' +
        projects +
        idle +
        '<small>' +
        (n < 4 ? 'Next builder at Core Lv. ' + (core < 3 ? 3 : 6) + '. ' : '') +
        'Every campaign star earned in a raid takes 10 seconds off all active projects. A group uses one builder.</small></div>',
      btn('map', icon('raid') + 'Raid', 'orange') + btn('catalog:up', 'Upgrades', 'teal'),
    );
    updateClocks(g);
  }
  return { status, menu, timer };
}
