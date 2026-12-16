import { U, H, levels, stats, unitInfo, heroInfo } from './engine.js';
import { skillInfo, getHero } from './heroes.js';
import { equipped, applyChip, chipIcon } from './chips.js';
import { icon } from './art.js';
import { feats } from './journey.js';
import { squadQuote, restoreSquad } from './workshop.js';
import { B, defense, trap, unlocked } from './engine.js';

import { chapterNames } from './raids.js';
const tips = {
  volt: 'Send Volt through a breach. Each third strike splashes 80% damage across 1.6 tiles.',
  glitch: 'Pair Glitch with a Tank to keep a tower quiet for 0.8s per hit.',
  mortar: 'Fire over walls into tight clusters. Splash deals 55% damage within 1.85 tiles.',
  runner: 'Send a group through an open gate to clear exposed producers.',
  tank: 'Lead the charge so the lighter bots can attack safely.',
  breaker: 'Deploy close to a seam. Each strike does six times the damage to a Firewall.',
  ranger: 'Reach across a Firewall while a Tank holds the tower’s attention.',
  patch: 'Follow a slow front line. Keep Patch away from splash damage.',
  arc: 'Aim for dense clusters where one bolt can reach three buildings.',
};
// Repeat each formation until the remaining space needs smaller bots.
const formations = {
  balanced: ['tank', 'ranger', 'breaker', 'patch', 'volt', 'arc', 'runner', 'runner'],
  power: ['tank', 'mortar', 'arc', 'volt', 'breaker', 'ranger', 'ranger', 'breaker'],
  support: ['tank', 'patch', 'glitch', 'ranger', 'tank', 'ranger', 'patch'],
};
function formation(g, key) {
  if (!Object.hasOwn(formations, key)) return null;
  const army = Object.fromEntries(Object.keys(U).map((k) => [k, 0]));
  const pool = formations[key].filter((k) => unitInfo(g, k).unlocked);
  let room = stats(g).spaceCap;
  while (room > 0) {
    const before = room;
    for (const k of pool) {
      if (U[k].space > room) continue;
      army[k]++;
      room -= U[k].space;
    }
    if (room === before) break;
  }
  army.runner += room;
  // Use a temporary slot for the same net price and refund cap as saved squads.
  return { ...g, squads: [{ army, chip: equipped(g) }] };
}

function intel(level) {
  const types = new Set(level.layout.map(([type]) => type));
  const row = (label, test) => {
    const names = Object.keys(B)
      .filter((type) => types.has(type) && test({ type }))
      .map((type) => B[type].name.replace(/ (Tower|Cannon|Trap)$/, ''));
    return names.length ? '<span><b>' + label + '</b> ' + names.join(' · ') + '</span>' : '';
  };
  return '<div class="siteIntel">' + row('Defense', defense) + row('Traps', trap) + '</div>';
}
const pips = (n) =>
  '<div class="pips" aria-label="Level ' +
  n +
  ' of 5">' +
  [1, 2, 3, 4, 5].map((i) => '<i class="' + (i <= n ? 'lit' : '') + '"></i>').join('') +
  '</div>';
export function recruitMenus(g, { button, btn, show, money, cost, stars, refillButton }) {
  const line = (label, current, next) =>
    '<div class="statline"><span>' +
    label +
    '</span><strong>' +
    current +
    (next && next !== current ? ' <em>→ ' + next + '</em>' : '') +
    '</strong></div>';
  const labNav = (hero) =>
    '<div class="labnav">' +
    btn('heroes', icon(getHero(g)?.key || 'atlas') + 'Heroes', hero ? 'orange' : 'slate') +
    btn('training', icon('lab') + 'Training', !hero ? 'teal' : 'slate') +
    btn('chips', chipIcon(equipped(g)) + 'Chips', 'purple') +
    '</div>';
  const skillFoot = () =>
    '<div class="funds">' +
    money('tokens', g.tokens) +
    money('energy', g.energy) +
    '</div>' +
    btn('squad', 'Squad', 'slate') +
    btn('map', 'Raid map', 'orange');
  function skillPanel(k) {
    const hero = H[k],
      t = skillInfo(g, k),
      n = t.level,
      equippedHero = getHero(g)?.key === k;
    const calc = (lv) =>
      hero
        ? heroInfo(k, lv)
        : applyChip(equipped(g), unitInfo({ ...g, training: { ...g.training, [k]: lv } }, k));
    const b = calc(n),
      after = t.max ? null : calc(n + 1);
    const reason = !t.unlocked
      ? hero
        ? 'Earn ' + t.requiredStars + ' campaign ' + (t.requiredStars === 1 ? 'star' : 'stars')
        : 'Upgrade the Bot Foundry to Lv. ' + t.requiredFoundry
      : t.max
        ? 'Fully upgraded'
        : t.error || 'Ready to upgrade';
    const skill = hero
      ? '<div class="signature">' +
        icon(b.ultimate.toLowerCase()) +
        '<div><h3>' +
        b.ultimate +
        '</h3><small>' +
        b.ultimateDesc +
        '</small></div></div>'
      : '<div class="signature">' +
        chipIcon(equipped(g)) +
        '<div><h3>Field tip</h3><small>' +
        tips[k] +
        '</small></div></div>';
    return `<section class="detailUnit ${k}">
    <div class="spotlight">
     ${icon(k)}
     <div><h3>${b.name} <span>Lv. ${n}</span></h3>${pips(n)}<p>${b.desc}</p>
     ${hero ? '<div class="heroActions">' + btn('try:' + k, 'Try free', 'slate') + btn('equip:' + (equippedHero ? 'none' : k), equippedHero ? 'Unequip' : 'Equip', 'teal', '', !t.unlocked) + '</div>' : ''}</div>
    </div>
    ${skill}
    <div class="statsGrid">${
      line('Health', b.hp, after?.hp) +
      line('Damage', b.damage, after?.damage) +
      line('Range', b.range) +
      line('Interval', +b.interval.toFixed(2) + 's') +
      line('Speed', +b.speed.toFixed(2)) +
      (b.heal
        ? line('Repair', b.heal, after?.heal)
        : b.ultimateDamage
          ? line(b.ultimate, b.ultimateDamage, after?.ultimateDamage)
          : b.ultimateHeal
            ? line(b.ultimate, b.ultimateHeal, after?.ultimateHeal)
            : hero
              ? line('Shield', b.duration + 's')
              : line('Space', b.space))
    }</div>
    <div class="trainAction"><div><h3>${!t.unlocked ? 'Locked' : t.max ? 'Level 5' : 'Upgrade to Lv. ' + (n + 1)}</h3>
    <small>${reason}</small>${!t.max && t.unlocked && t.error ? '<small>Core ' + t.requiredCore + ' · ' + t.requiredStars + ' stars</small>' : ''}</div>
    ${t.unlocked && !t.max ? btn('skill:' + k, cost(t.cost), 'teal', 'Upgrade ' + b.name, !!t.error) : ''}</div>
   </section>`;
  }
  function training(k = 'runner') {
    if (!U[k]) k = 'runner';
    const rail = Object.entries(U)
      .map(([key, u]) => {
        const t = skillInfo(g, key);
        return button(
          'training:' + key,
          icon(key) +
            '<span>' +
            u.name +
            '<small>' +
            (t.unlocked ? 'Lv. ' + t.level : 'Foundry ' + t.requiredFoundry) +
            '</small></span>' +
            (t.error ? '' : '<i>↑</i>'),
          'unitChoice ' + (key === k ? 'active' : ''),
        );
      })
      .join('');
    show(
      'training',
      'Training',
      labNav(false) +
        '<div class="locker"><div class="unitRail">' +
        rail +
        '</div>' +
        skillPanel(k) +
        '</div><small class="lockerNote">Permanent upgrades apply to every bot of that type. Stats include your Lab and fitted chip. Loan squads use their own stats.</small>',
      skillFoot(),
    );
  }
  function heroes(k) {
    if (!H[k]) k = getHero(g)?.key || 'atlas';
    const rail = ['atlas', 'nova', 'iris', 'sage']
      .map((key) => {
        const u = H[key];
        const t = skillInfo(g, key);
        return button(
          'heroes:' + key,
          icon(key) +
            '<span>' +
            u.name +
            '<small>' +
            (getHero(g)?.key === key ? 'Equipped' : t.unlocked ? 'Lv. ' + t.level : t.requiredStars + ' ★') +
            '</small></span>',
          'unitChoice ' + (key === k ? 'active' : ''),
        );
      })
      .join('');
    show(
      'heroes',
      'Heroes',
      labNav(true) +
        '<div class="locker heroLocker"><div class="unitRail">' +
        rail +
        '</div>' +
        skillPanel(k) +
        '</div><small class="lockerNote">Try any hero free with a loan squad against your village. In raids your hero joins the first deployment. Use their ability once while they’re alive.</small>',
      skillFoot(),
    );
  }
  function autoSquad(key) {
    const plan = formation(g, key);
    if (!plan) return 'Choose a formation';
    const error = restoreSquad(plan, 0);
    if (error) return error;
    g.army = plan.army;
    g.energy = plan.energy;
    return null;
  }
  function quickPicks() {
    const choices = Object.keys(formations)
      .map((key) => {
        const plan = formation(g, key),
          { cost, error } = squadQuote(plan, 0);
        const target = plan.squads[0].army,
          units = Object.keys(U).filter((k) => target[k]);
        const title = units.map((k) => target[k] + ' × ' + U[k].name).join(', ');
        const current = Object.keys(U).every((k) => target[k] === (g.army[k] || 0));
        const price = current
          ? 'In use'
          : error
            ? 'Need ' + money('energy', cost - g.energy)
            : cost
              ? (cost < 0 ? '+' : '−') + money('energy', Math.abs(cost))
              : 'Free';
        const label = key[0].toUpperCase() + key.slice(1);
        return button(
          'autosquad:' + key,
          '<strong>' + label + '</strong><span>' + price + '</span>',
          'unitChoice quickPick ' + (current ? 'active' : ''),
          label + ' · ' + title + (error ? ' · ' + error : ''),
          current || !!error,
        );
      })
      .join('');
    return '<div class="quickPicks">' + choices + '</div>';
  }
  function squad() {
    const s = stats(g),
      hero = getHero(g);
    const heroStrip = button(
      'heroes',
      icon(hero?.key || 'atlas') +
        '<div class="grow"><h3>' +
        (hero ? H[hero.key].name + ' · Lv. ' + hero.level : 'Heroes') +
        '</h3><small>' +
        (hero
          ? H[hero.key].ultimate + ' · Joins your first deployment'
          : s.stars
            ? 'Select a hero to lead the squad'
            : 'Try all four heroes free · Atlas unlocks at 1 ★') +
        '</small></div><b>Heroes ›</b>',
      'captainLink ' + (hero?.key || 'atlas'),
    );
    const list = Object.keys(U)
      .map((k) => {
        const b = applyChip(equipped(g), unitInfo(g, k)),
          n = g.army[k] || 0;
        return `<div class="card recruit ${k}">
     ${button('training:' + k, icon(k), 'bio', 'Train ' + b.name + ' skills')}
     <div class="grow"><h3>${b.name} <small>Lv. ${b.training || 1}</small></h3><small>${b.desc}</small><div class="price">${b.space} space · ${b.cost ? money('energy', b.cost) : 'Free'}</div></div>
     ${b.unlocked ? '<div class="row">' + btn('less:' + k, '−', 'square slate', 'Remove ' + b.name, !n) + '<b class="count">' + n + '</b>' + btn('more:' + k, '+', 'square teal', 'Train ' + b.name, b.cost > g.energy || s.space + b.space > s.spaceCap) + '</div>' : '<b class="gate">Foundry<br>Lv. ' + b.unlock + '</b>'}</div>`;
      })
      .join('');
    show(
      'squad',
      `Squad · ${s.space}/${s.spaceCap} space`,
      heroStrip +
        quickPicks() +
        '<div class="grid roster">' +
        list +
        '</div><small class="lockerNote">Tap a portrait to upgrade that bot. Removing bots refunds Energy up to your storage cap.</small>',
      money('energy', g.energy) +
        btn('presets', 'Presets', 'slate') +
        btn('training', 'Training', 'teal') +
        btn('chips', chipIcon(equipped(g)) + 'Chips', 'purple') +
        refillButton() +
        btn('map', 'Raid map', 'orange'),
    );
  }
  function map(chapter) {
    const s = stats(g),
      next = levels.findIndex((l, i) => !g.stars[i]);
    if (!Number.isInteger(chapter) || !chapterNames[chapter])
      chapter = next < 0 ? chapterNames.length - 1 : Math.floor(next / 4);
    const first = chapter * 4;
    const routes = chapterNames
      .map((name, c) => {
        const earned = levels.slice(c * 4, c * 4 + 4).reduce((n, _, j) => n + (g.stars[c * 4 + j] || 0), 0);
        return button(
          'chapter:' + c,
          icon('valley' + c * 4) +
            '<span><strong>' +
            name +
            '</strong><small>' +
            (c + 1) +
            '　★ ' +
            earned +
            '/12</small></span>',
          'region ' + (chapter === c ? 'active' : '') + ' zone' + c,
          'Chapter ' + (c + 1) + ' · ' + name + ' · ' + earned + ' of 12 stars',
        );
      })
      .join('');
    const cards = levels
      .slice(first, first + 4)
      .map((l, j) => {
        const i = first + j,
          open = unlocked(g, i),
          record = g.log?.raids?.[i];
        return button(
          'scout:' + i,
          `<div class="vignette">${icon('valley' + i)}${stars(g.stars[i] || 0)}</div><div class="grow"><h3>${i + 1}. ${l.name}</h3>
     <small>${open ? l.desc : 'Clear ' + levels[i - 1].name + ' first'}</small>
     ${intel(l)}${open ? cost(l.loot) : ''}<small class="feat">${record?.seal ? '✓ Seal earned' : feats[i][1]}${record?.seconds ? ' · ' + record.seconds + 's best' : ''}</small></div>`,
          'card raidSite ' + (next === i ? 'ready' : ''),
          '',
          !open,
        );
      })
      .join('');
    show(
      'map',
      'Raid map',
      '<div class="routes">' +
        routes +
        '</div><div class="between sectionName"><h3>' +
        (chapter + 1) +
        ' · ' +
        chapterNames[chapter] +
        '</h3><b>' +
        s.stars +
        ' / ' +
        levels.length * 3 +
        ' ★</b></div><div class="grid">' +
        cards +
        '</div><small class="lockerNote">One star opens the next valley. For a seal, earn at least two stars and complete the green objective. Loot shown for a first full clear.</small>',
      '<b>' +
        s.space +
        '/' +
        s.spaceCap +
        ' space</b>' +
        btn('squad', 'Squad') +
        refillButton() +
        btn('friendly', 'Friendly raid', 'purple'),
    );
  }
  return { heroes, training, squad, map, autoSquad };
}
