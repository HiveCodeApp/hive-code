// The picture at the top of the guide is captured from each arena in play.
export function manual({ field, touch, icon, modal, close, click }) {
  const key = (code, gesture) => (touch ? gesture : code);
  const row = (title, help) => `<div class="row"><strong>${title}</strong><span>${help}</span></div>`;
  const info = (title, copy) => `<p><b>${title}</b> ${copy}</p>`;
  const perk = (spec, title, copy, color) =>
    `<div class="perkRow"><i style="color:${color}">${icon('perk' + spec)}</i><p><b>${title}</b> ${copy}</p></div>`;
  const pages = {
    Moves: [
      row('Cut left or right', key('A / D or ← / →', 'Swipe sideways')),
      row('Jump', key('Space, W or ↑', 'Swipe up')),
      row('Slide', key('S or ↓ · hold to stay low', 'Swipe down')),
      row('Pause', key('Escape or P', 'Tap pause')),
      `<div class="signs">${[
        ['#ff8a22', '▲', 'Jump'],
        ['#218ef7', '▼', 'Slide'],
        ['#ffc620', '≪', 'Double jump'],
        ['#ef2545', '×', 'Dodge'],
      ]
        .map(([c, s, n]) => `<div><i style="--sign:${c}">${s}</i>${n}</div>`)
        .join('')}</div>`,
      info(
        'Read the coins.',
        'Follow their height and direction. Jump twice for high cases, jump out of a slide for extra height or slide in the air to land fast.',
      ),
    ],
    Scoring: [
      info(
        field ? 'Goal-line dive' : 'Slam dunk',
        `Hit the green pad. ${key(field ? 'Press S' : 'Press Space', field ? 'Swipe down' : 'Swipe up')} in the green half of the bar for 1,500 base points. Steer in the air when the target moves to another lane.`,
      ),
      info(
        field ? 'Deep pass' : 'Three-pointer',
        `At a power fork, stay in the middle. ${key('Press Q', 'Tap the play button')} when the bar turns green for 1,200 base points and eight Rush charges. A side route gives a power-up.`,
      ),
      info(
        'Three stars',
        `From stage 2, take the raised side route. Collect two stars, then ${field ? 'slide for the low star' : 'jump for the high star'}. Get all three for extra points, 10 coins and a full special.`,
      ),
      info(
        'Chain bonus',
        'Keep scoring plays, close calls and clean clears within five seconds. Every fourth success increases the multiplier, up to 5×.',
      ),
    ],
    Powers: [
      info(
        field ? 'Blitz' : 'Bank Shot',
        `${key('Press E', 'Tap the special button')} ${field ? 'to break through blockers for 2.35 seconds and score 250 points per hit.' : 'within 48 m of a gate to send the ball through the entire row.'} Four clean clears, tricks or near misses refill it.`,
      ),
      info(
        'Rush',
        `Collect 30 coins, then ${key('press Shift', 'tap the full meter')} to smash through gates and double points for five seconds. A last-second dodge earns up to five charges.`,
      ),
      perk('shield', 'Shield', 'Absorbs one hit.', '#56eaff'),
      perk('magnet', 'Magnet', 'Pulls nearby coins into reach.', '#ff699b'),
      perk('flight', 'Wings', 'Fly above gates for five seconds.', '#ffcf39'),
      perk('double', 'Double score', 'Stacks with Rush and chains.', '#cea7ff'),
    ],
    League: [
      info(
        'Play',
        'Every run has a new course. Each 250 m stage brings a new task. Finish it before the progress bar fills for coins and points. Each regular run allows one free continue.',
      ),
      info(
        'League Tour',
        'Beat a 250 m event in either sport to open the next stage. Each first win pays a bonus.',
      ),
      info(
        'Daily Cup',
        'Set a distance in both arenas for a combined medal. Layouts stay fixed until midnight UTC.',
      ),
      info('Locker & missions', 'Claim rewards and spend coins on kits. Each one unlocks for both sports.'),
      info(
        'Cameras & graphics',
        `Pause to choose Fast, Auto or Ultra. ${key('Press R', 'Tap Replay')} after a run to scrub, slow down or change the camera.`,
      ),
    ],
  };
  const titles = Object.keys(pages);
  modal(
    `<div class="coach">
  <div class="coachImage"><small>${field ? 'Football' : 'Basketball'}</small><h1>How to play</h1></div>
  <div class="coachTabs" aria-label="Instructions">${titles.map((t) => `<button type="button">${t}</button>`).join('')}</div>
  <div id="lesson"></div><button class="primary" id="okay">Got it</button></div>`,
    close,
  );
  const lesson = document.getElementById('lesson');
  const buttons = [...document.querySelectorAll('.coachTabs button')];
  function show(n) {
    for (let i = 0; i < buttons.length; i++) buttons[i].setAttribute('aria-pressed', i === n);
    lesson.innerHTML = pages[titles[n]].join('');
    document.getElementById('panel').scrollTop = 0;
  }
  buttons.forEach(
    (b, i) =>
      (b.onclick = () => {
        click();
        show(i);
      }),
  );
  document.getElementById('okay').onclick = close;
  show(0);
}
