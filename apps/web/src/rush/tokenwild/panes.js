import { layouts } from './layouts.js';
import { badge } from './medals.js';
import { icon } from './art.js';
import { chips } from './chips.js';
import { dailyInfo } from './daily.js';
import { trials } from './trials.js';
import { feats, progress, ranks } from './journey.js';
import { levels, stats, U, H } from './engine.js';
import { squadQuote, exportChallenge } from './workshop.js';
export function createPanes(g, { btn, button, money, cost, show, stars }) {
  const row = (k, title, line, tail = '') =>
    badge(k) + '<div class="grow"><h3>' + title + '</h3><small>' + line + '</small></div>' + tail;
  const roster = (army) =>
    '<div class="minis">' +
    Object.keys(U)
      .filter((k) => army[k])
      .map((k) => '<span>' + icon(k) + ' ×' + army[k] + '</span>')
      .join('') +
    '</div>';
  function journal() {
    const p = progress(g),
      tier = ranks[p.rank],
      next = ranks[p.rank + 1],
      log = g.log,
      d = dailyInfo();
    const target = levels.findIndex((l, i) => !g.stars[i]);
    const openTrial = trials.findIndex((t, i) => !log.trials[i]?.score);
    const heading = target < 0 ? 'Improve your best stars' : levels[target].name;
    const suggestion = target < 0 ? 'Check the map for unearned seals.' : levels[target].desc;
    const supply = cost(log.reserve);
    show(
      'journal',
      'Field log',
      `<div class="list">
    <div class="heroRank">${badge(tier[0])}<div class="grow"><h3>${tier[1]} pilot · ${p.points} merit</h3>
     <div class="track"><i style="width:${next ? Math.round((100 * (p.points - tier[2])) / (next[2] - tier[2])) : 100}%"></i></div>
     <small>${next ? next[2] - p.points + ' more to reach ' + next[1] : 'Highest rank reached'} · ${p.campaign} stars · ${p.seals} seals · ${p.medals} medals · ${p.daily} daily</small></div></div>
    <div class="portraits">${ranks.map(([k, name, n]) => button('wear:' + k, badge(k) + '<b>' + name + '</b><small>' + (p.points < n ? n + ' merit' : p.portrait === k ? 'Wearing' : 'Wear') + '</small>', p.portrait === k ? 'fitted' : '', name + ' emblem', p.points < n)).join('')}</div>
    ${supply ? '<div class="card ready"><div class="grow"><h3>Supply cache</h3>' + supply + '<small>Overflow stays here until you have space.</small></div>' + btn('claim', 'Collect', 'teal') + '</div>' : ''}
    <div class="grid">
    ${button('daily', row('daily', 'Daily · ' + d.title, d.desc, stars(log.days[d.key]?.score || 0)), 'card')}
    ${button('defense', row('trials', 'Defense trials', openTrial < 0 ? 'Try to save more buildings.' : trials[openTrial].name + ' · ' + trials[openTrial].tip, '<b>' + p.medals + '/' + trials.length * 3 + ' medals</b>'), 'card')}
    ${button('map', icon('raid') + '<div><h3>' + heading + '</h3><small>' + suggestion + '</small><b>' + p.campaign + '/' + levels.length * 3 + ' stars</b></div>', 'card')}
    ${button('history', row('rally', 'Battle log', 'Watch your last three fights. Scout another opening.', '<b>' + g.replays.length + ' saved</b>'), 'card')}
    </div><small>Each new star, seal or defense medal adds one merit. Daily merit counts the best stars on each of twelve missions. No streaks to maintain.</small></div>`,
      btn('layouts', 'Layouts', 'slate') +
        btn('friendly', 'Friendly raid', 'purple') +
        btn('guide', 'How to play'),
    );
  }
  function daily() {
    const d = dailyInfo(),
      best = g.log.days[d.key];
    show(
      'daily',
      'Daily expedition',
      `<div class="list">
    <div class="heroRank">${icon('valley' + d.index)}<div><h3>${d.title}</h3><small>${d.map} · ${d.difficulty} · ${d.time}s</small></div>${stars(best?.score || 0)}</div>
    <h3>${d.desc}</h3>
    <div class="card"><div class="grow"><h3>Loan squad</h3>${roster(d.army)}
    ${icon('boost')} ×${d.powers.boost} Overclock &nbsp; ${icon('freeze')} ×${d.powers.freeze} Freeze
    <small>Free attempts. Your army and campaign progress stay intact.</small></div></div>
    <div class="row">${badge('rally')}<div><h3>Field tip</h3>${d.tip}</div></div>
    <div>Each new star today adds ${cost({ tokens: 100, energy: 50 })} to your supply cache.</div>
    <small>${best?.score && Number.isFinite(best.seconds) ? 'Best today · ' + best.seconds + 's. ' : ''}The mission changes at local midnight. An active run keeps its original date.</small>
    </div>`,
      btn('journal', 'Field log', 'slate') + btn('dailyStart', 'Scout for free', 'teal'),
    );
  }
  function defense() {
    const log = g.log;
    show(
      'defense',
      'Defense trials',
      `<div class="list">
     <small>Protect the Core to open the next trial. Each new medal adds ${cost({ tokens: 80, energy: 40 })} to your cache. Your real buildings take no damage.</small>
     ${trials
       .map((t, i) => {
         const open = i === 0 || log.trials[i - 1]?.score > 0,
           best = log.trials[i]?.score || 0;
         return button(
           'trial:' + i,
           badge('trials') +
             '<div class="grow"><h3>' +
             (i + 1) +
             '. ' +
             t.name +
             '</h3><small>' +
             t.desc +
             '</small></div>' +
             (open ? stars(best) : '<b>Locked</b>'),
           'card ' + (open && !best ? 'ready' : ''),
           '',
           !open,
         );
       })
       .join('')}
     <small>Silver needs 60% Core and 70% village integrity. Gold needs 85% and 90%. Village integrity averages the health left in each building, excluding walls, traps and decorations.</small>
   </div>`,
      btn('layouts', 'Layouts', 'slate') +
        btn('scout:-1', 'Practice') +
        btn('friendly', 'Friendly raid', 'purple'),
    );
  }
  function trial(index) {
    const t = trials[index];
    show(
      'trial',
      t.name,
      `<div class="list"><h3>${t.desc}</h3>
    ${t.waves.map((wave, i) => '<div class="card"><div><h3>Wave ' + (i + 1) + ' · ' + wave.side + ' · ' + wave.time + 's</h3>' + roster(Object.fromEntries(Object.keys(U).map((k) => [k, wave.units.filter((a) => a === k).length]))) + '</div></div>').join('')}
    <div class="row">${badge('trials')}<div><h3>Build tip</h3>${t.tip}</div></div><small>North is the upper right edge. East is the lower right. Watch the markers for incoming waves.</small></div>`,
      btn('defense', 'Back', 'slate') +
        btn('close', 'Edit village') +
        btn('trialStart:' + index, 'Start trial', 'teal'),
    );
  }
  function history() {
    show(
      'history',
      'Battle log',
      `<div class="list">${
        g.replays
          .map((a, i) => {
            const defense = a.index < 0;
            const title = a.friendly
              ? 'Friendly raid'
              : a.daily
                ? dailyInfo(a.daily.key, { legacy: a.daily.rotation !== 12 }).title
                : trials[a.trialIndex]?.name || (defense ? 'Defense practice' : levels[a.index].name);
            const score = defense ? (a.coreHeld ? 'Core held' : 'Core fell') : a.stars + '/3 stars';
            return (
              '<div class="row historyItem">' +
              button(
                'replay:' + i,
                (defense ? badge('trials') : icon('valley' + a.index)) +
                  '<div class="grow"><h3>' +
                  title +
                  '</h3><small>' +
                  score +
                  ' · ' +
                  a.percent +
                  '% destroyed · ' +
                  Math.ceil(a.elapsed) +
                  's</small></div><b>Watch ▶</b>',
                'card grow',
              ) +
              (defense ? '' : btn('replayCode:' + i, 'Share', 'purple')) +
              '</div>'
            );
          })
          .join('') || '<p>Finish a battle to unlock its replay here.</p>'
      }<small>Keep three recent battles on this device. Share an attack with a friend or watch their recording for free.</small>
   <div class="row"><input id="runCode" type="text" maxlength="16000" spellcheck="false" aria-label="Replay code" placeholder="Paste a replay code">${btn('watchCode', 'Watch', 'teal')}</div></div>`,
      btn('journal', 'Field log', 'slate') + btn('map', 'Raid map', 'orange'),
    );
  }
  function slots(squad) {
    const id = squad ? 'presets' : 'layouts',
      table = (squad ? g.squads : g.layouts) || [];
    show(
      id,
      squad ? 'Squad presets' : 'Village layouts',
      `<div class="list"><p class="lead">${squad ? 'Save the current squad, hero and chip. Switching pays or refunds the difference in Energy.' : 'Apply a free layout with your own buildings. Upgrades and harvests stay intact. Undo restores your last design.'}</p>
     ${squad ? '' : layouts.map((v, i) => '<div class="card slot ready">' + icon(i ? 'grove' : 'coil') + '<div class="grow"><h3>' + v.name + '</h3><small>' + v.desc + '</small></div>' + btn('remix:' + i, 'Apply', 'teal') + '</div>').join('')}
     ${[0, 1, 2]
       .map((i) => {
         const rec = table[i],
           q = squad && rec ? squadQuote(g, i) : null;
         const content = !rec
           ? '<small>Empty</small>'
           : squad
             ? roster(rec.army) +
               '<small>' +
               chips[rec.chip].name +
               ' · ' +
               (H[rec.captain]?.name || (rec.captain === 'none' ? 'No hero' : 'Keep hero')) +
               ' · ' +
               (q.error ||
                 (!q.cost
                   ? 'Free switch'
                   : q.cost > 0
                     ? q.cost + ' Energy'
                     : 'Refund up to ' + -q.cost + ' Energy')) +
               '</small>'
             : '<small>Saved configuration</small>';
         return (
           '<div class="card slot"><div class="grow"><h3>Slot ' +
           (i + 1) +
           '</h3>' +
           content +
           '</div><div class="row">' +
           btn('store:' + i, rec ? 'Replace' : 'Save', 'slate') +
           (rec ? btn('restore:' + i, 'Load', 'teal', '', !!q?.error) : '') +
           '</div></div>'
         );
       })
       .join('')}</div>`,
      squad
        ? btn('squad', 'Squad')
        : btn('build', 'Build') + btn('defense', 'Trials', 'teal') + btn('friendly', 'Share', 'purple'),
    );
  }
  function friendly() {
    show(
      'friendly',
      'Friendly raid',
      `<div class="list"><h3>Challenge a friend</h3>
    <small>Copy this code to share your layout and building levels. Your wallet and player records stay private.</small>
    <div class="row"><input id="shareCode" readonly aria-label="Your challenge code" value="${exportChallenge(g)}">${btn('copyCode', 'Copy')}</div>
    <h3>Attack a layout</h3><textarea id="challenge" rows="3" maxlength="16000" spellcheck="false" aria-label="Challenge code" placeholder="Paste a village or replay code"></textarea>
    <small>Use a copy of your squad for free. After the fight, share your attack from the Battle log. Paste a friend’s replay here to see how their bots did.</small>
    </div>`,
      btn('layouts', 'Layouts', 'slate') + btn('self', 'Test my base') + btn('import', 'Open', 'teal'),
    );
  }
  return { journal, daily, defense, trial, history, slots, friendly };
}
