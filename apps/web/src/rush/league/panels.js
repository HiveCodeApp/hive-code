import { Turntable } from './locker.js';
import { kits } from './run.js';

export function makePanels({ $, fmt, modal, back, data, mode, icon, audio, click, career }) {
  let table = null;
  function stop() {
    table?.close();
    table = null;
  }
  function locker() {
    const m = data.mode;
    let kit = data.kit[m];
    modal(
      `<h1>Locker</h1>
  <p>${m ? 'Kansas City Storm' : 'Los Angeles Blaze'} · <span class="gold" id="balance"></span></p>
  <div id="kitCanvas" aria-label="Jersey preview. Drag to rotate."></div>
  <div class="kits">` +
        kits
          .map(
            ([name, cost, ...palette], i) =>
              `<button class="kit" style="--kit:${palette[2 * m]};--trim:${palette[2 * m + 1]}" id="k${i}">${icon('shirt')}<span>${name}</span><b></b></button>`,
          )
          .join('') +
        '</div><p id="msg">Drag the runner to rotate. Unlock kits for both modes.</p><button class="primary" id="equip"></button>',
      back,
    );
    try {
      table = new Turntable($('kitCanvas'), m);
    } catch {
      $('kitCanvas').hidden = true;
    }
    function select(i) {
      kit = i;
      table?.show(i);
      $('balance').textContent = fmt(data.bank) + ' coins';
      kits.forEach(([, price], j) => {
        const b = $('k' + j);
        b.setAttribute('aria-pressed', i === j);
        b.querySelector('b').textContent =
          data.kit[m] === j ? 'Equipped' : data.owned.includes(j) ? 'Owned' : price + ' coins';
      });
      const unlocked = data.owned.includes(i),
        need = kits[i][1] - data.bank;
      $('equip').textContent =
        data.kit[m] === i
          ? 'Done'
          : unlocked
            ? 'Equip'
            : need > 0
              ? 'Back to menu'
              : 'Unlock • ' + kits[i][1] + ' coins';
      $('msg').textContent =
        !unlocked && need > 0
          ? 'Earn ' + need + ' more coins to unlock ' + kits[i][0] + '.'
          : 'Drag the runner to rotate. Kits unlock for both modes.';
    }
    kits.forEach(
      (_, i) =>
        ($('k' + i).onclick = () => {
          click();
          select(i);
        }),
    );
    $('equip').onclick = () => {
      if (data.kit[m] === kit) return back();
      if (!data.owned.includes(kit)) {
        const cost = kits[kit][1];
        if (data.bank < cost) return back();
        data.bank -= cost;
        data.owned.push(kit);
        audio.fx('power');
      } else click();
      data.kit[m] = kit;
      mode(m);
      select(kit);
    };
    select(kit);
  }
  function missions() {
    const tasks = career.list().sort((a, b) => b.done - a.done || b.value / b.target - a.value / a.target);
    modal(
      `<h1>Missions</h1><p>Both arenas · <span class="gold">${fmt(data.bank)} coins</span></p>` +
        tasks
          .map(
            (c) => `<div class="mission">
   <h3>${c.name} · ${c.rank + 1}</h3><p>${c.desc}</p>
   <progress value="${Math.min(c.value, c.target)}" max="${c.target}"></progress>
   <b>${fmt(c.value)} / ${fmt(c.target)}${c.unit} · +${c.reward} coins</b>
   ${c.done ? `<button class="secondary" id="task-${c.k}">Claim ${c.reward} coins</button>` : ''}</div>`,
          )
          .join('') +
        '<button class="primary" id="done">Done</button>',
      back,
    );
    for (const c of tasks)
      if (c.done)
        $('task-' + c.k).onclick = () => {
          career.claim(c.k);
          audio.wake();
          audio.fx('goal');
          mode(data.mode);
          missions();
        };
    $('done').onclick = back;
  }
  return { stop, locker, missions };
}
