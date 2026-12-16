// Each row runs west to east. The launch floe melts too. The lighthouse never does.
// . sea   S start   E lighthouse   o ice   2 double ice   * star
// + sun   = sun bridge   @ paired portal   # solid ice block
function stage(name: string, rows: string[]) {
  const cells = rows.join('');
  const ice = Array.from(cells, (tile) =>
    tile === '.' || tile === '#' || tile === 'E' ? 0 : tile === '2' ? 2 : 1,
  );
  return {
    name,
    cells,
    width: rows[0].length,
    height: rows.length,
    start: cells.indexOf('S'),
    exit: cells.indexOf('E'),
    portals: [cells.indexOf('@'), cells.lastIndexOf('@')],
    ice,
    total: ice.reduce<number>((sum, n) => sum + n, 0),
  };
}

export const seas = ['Moonlit Inlet', 'Crystal Coast', 'Sunrise Sound', 'Starfall Strait'];
export const stagesPerSea = 6;

export type Mode = 'classic' | 'slide';

function campaign(mode: Mode, layouts: ReturnType<typeof stage>[]) {
  return layouts.map((board, i) => ({ ...board, mode, sea: Math.floor(i / stagesPerSea) }));
}

export const stages = campaign('classic', [
  // Moonlit Inlet
  stage('First Light', ['..oo*o..', '..oooo..', '..o..o..', 'Soo..ooE']),
  stage('Snowcap', ['.oo*oo..', '.o...o..', '.ooooo..', 'SooooooE']),
  stage('Tide Pool', ['..oooE', '..o.oo', '.ooooo', '.ooo.o', 'Soo*oo']),
  stage('Foxglove', ['..ooo..', 'ooo.ooo', 'Soo*ooE', '.oo.oo.', '..ooo..']),
  stage('High Water', ['Eoooo.oo', '..ooo.o*', '..oooooo', '.oo..ooo', '.ooooooS']),
  stage('Moonrise', ['...ooo...', '..oo.oo..', 'oooo*oooo', 'oo.ooo.oo', 'So.o.o.oE', '.ooo.ooo.']),
  // Crystal Coast
  stage('Double Dip', ['...*...', '...2...', 'Soo2ooE']),
  stage('Ice Bloom', ['..ooo..', '..o.o..', 'So2o2oE', '..o.o..', '..o*o..']),
  stage('Switchback', ['.oooooo.', '.ooo..o.', 'Soo2o.oE', '...2o...', '...*....']),
  stage('Snow Angel', ['oo...oo', 'o2ooo2o', 'oooo.oo', 'ooo*.oo', 'So...oE']),
  stage('Knot Garden', ['So..ooo.', '.2oo2.o.', 'oo..o.o*', 'o.o22ooo', 'oooo..oE']),
  stage('Driftwood', ['Eoo.oo*o', '..o.2..o', 'oo2o2ooo', 'o..oooo.', 'ooo2oo2o', '...o..oS']),
  // Sunrise Sound
  stage('Sunbeam', ['..o+o...', '..o.o...', 'Soo.==oE', '......o*', '......oo']),
  stage('Warm Current', ['..oo+..', 'Soo.oo.', '.oo..o.', '..==o2E', '..*ooo.']),
  stage('Twin Peaks', ['S2o..oooE', '.oo..ooo.', '.o+===oo.', '.o.oo..o.', '.ooo*ooo.']),
  stage('Firelight', ['..oo...oE', '..o+...=.', 'So2o==o2.', '..o.oooo.', '..*oooo..']),
  stage('Golden Hour', ['oo+..oooo', 'oo2..o..o', 'oo2==2oo*', '.S2o.=...', '..oo.=ooE']),
  stage('Solstice', ['.ooo+ooo..', '.oo.oo.ooo', 'So2o==o2oE', '..o.oo.o..', '..oo*ooo..']),
  // Starfall Strait
  stage('Star Tunnel', ['.ooo...ooo', 'Sooo...o*o', '..o@...@oo', '.........E']),
  stage('Stargazer', ['Sooo..ooo.', '.o*o..o.o.', '.ooo..@.oo', '.ooo...ooo', '.oo@...ooE']),
  stage('Northern Pass', ['...2o*o..', 'ooo2..ooE', 'o@.oooo.o', 'oo.2..oo2', 'Soo2..@oo']),
  stage('Lunar Bay', ['S2o...o*o', '.o+...o.o', 'oo2===2oo', 'o.o...o.@', '@.ooooo.E']),
  stage('Afterglow', ['.oooo.ooo.', '.oo.o.o.oo', 'So2.@.2ooE', '..2o..o.=.', '..o+oo2=2*', '..ooo.@.oo']),
  stage('Daybreak', [
    '...ooo...oo',
    '.o+2.oo..oE',
    'ooo2..2==o.',
    'S..@..o.ooo',
    '.o*o..o.o.o',
    '.ooo==2oo.@',
  ]),
]);

// A real block backs every safe turn. A ring of water and blocks keeps
// even the outermost falls visible inside the frame.
export const slideStages = campaign('slide', [
  // Moonlit Inlet
  stage('First Glide', ['......#.', '#ooooo*.', '.oooE.o.', '.#Soooo#', '........']),
  stage('Snow Loop', ['......#..', '.#ooo*o..', '#oo...o..', '.o#Sooo#.', '.ooooooE.', '.#....#..']),
  stage('Slipstream', ['......#.', '.#Eooo*.', '.oooooo#', '.o.Sooo#', '#oooooo.', '...#..#.']),
  stage('Wind Chime', ['..#..#....', '#oooSoooo#', '.ooooo#.o.', '.#oooooo*.', '.Eo..#..#.', '..#.......']),
  stage('Ice Shelf', [
    '.#..#.....',
    '.oooooo#..',
    '#oooS#ooo#',
    '#oooooooE.',
    '.ooooo#o..',
    '.#...o*o#.',
    '.....#....',
  ]),
  stage('North Wind', [
    '.#........',
    '.oo##...E.',
    '#oooooooo#',
    '.oooSoooo#',
    '.ooo#.#.o.',
    '.o#oooo.o.',
    '#ooo.#o*o.',
    '...#....#.',
  ]),
  // Crystal Coast
  stage('Rebound', ['.....#.', '...#o*.', '.Soo22#', '....Eo.', '.....#.']),
  stage('Blue Lagoon', ['.....#...', '.#..#ooo#', '.ooo22#E.', '.o..So#..', '#*oooo...', '....##...']),
  stage('Snow Drift', [
    '.#.......',
    '.oooo#...',
    '.o##oooE.',
    '.Soo22#..',
    '..o.#o...',
    '.#oo*o...',
    '.....#...',
  ]),
  stage('Half Pipe', [
    '....#.....',
    '.#.#oo*oo#',
    '#oo2o#.#o.',
    '.o#2ooooE.',
    '#ooo#..o..',
    '.#Sooooo#.',
    '...#......',
  ]),
  stage('Pinwheel', [
    '........#.',
    '.So#....o.',
    '#o22oooo2#',
    '#oo2#o*oo.',
    '.o#o.o..#.',
    '.ooo#oooE.',
    '.#...#....',
  ]),
  stage('Skating Rink', [
    '....#.#..#.',
    '..#ooooooo.',
    '..#oSoo#.o.',
    '.E#2ooooo*#',
    '#2o2o##o...',
    '.2.#o..o...',
    '.o#o2ooo#..',
    '.#..#......',
  ]),
  // Sunrise Sound
  stage('Sun Track', ['.......', '.Sooo+#', '#oo*oo.', '.o...#.', '.==ooE.', '.#.....']),
  stage('Bright Bend', ['...##....', '.#+oo....', '.#oSo#.#.', '#o2ooo==.', '.Eoooo*o#', '..#.#....']),
  stage('Switchyard', [
    '..#.......',
    '.Soo===o#.',
    '.oo#ooooE.',
    '.oo.o..#o.',
    '.oo.o#o2o#',
    '.+o#oo*o#.',
    '.#..#.....',
  ]),
  stage('Spark Run', ['..#...#...', '.#ooooo*o#', '.S2+ooo#o.', '..o.#o2oE.', '.#o===oo#.', '..#..##...']),
  stage('Solar Flare', [
    '.....#.....',
    '.#...==oo#.',
    '.==ooo##*..',
    '.o..#oooo#.',
    '#oSoo2#22o#',
    '#oooo2o+#E.',
    '.##..#.....',
  ]),
  stage('Sun Circuit', [
    '...#.#.....',
    '..#+oooo#..',
    '..#2oS#o...',
    '#oo2oo=ooo#',
    '.o.###=#.o.',
    '.ooEooo#.o.',
    '.#.#ooooo*.',
    '.........#.',
  ]),
  // Starfall Strait
  stage('Warp Speed', [
    '...#.......',
    '.#oo....@E.',
    '.Soo....oo.',
    '.o@o....oo.',
    '.ooo#...o*#',
    '.#......#..',
  ]),
  stage('Twilight', [
    '.#......#...',
    '.oooo#..o*o#',
    '.o#oo..#o.o.',
    '.o@o#..oo#E.',
    '.Soo...o.@o#',
    '.#oo..#oooo#',
    '...#.....##.',
  ]),
  stage('Polaris', [
    '.#.....#...',
    '.ooo##o2*o#',
    '.o.o#o22#E.',
    '.o.o..#o...',
    '.o.o.@22#..',
    '.o.o..oo@..',
    '.S.oooo#...',
    '...#.......',
  ]),
  stage('Solar Wind', [
    '.#.#....#..',
    '.o===o#@2o#',
    '.*#o@ooo2E.',
    '#ooo.#..o..',
    '..ooSooo+#.',
    '.#o2o#.....',
    '...##......',
  ]),
  stage('Comet Tail', [
    '.#.#....#.#.',
    '.oo2ooo#o*o#',
    '.o#2ooo.o#o.',
    '#o22#.##o==#',
    '.Soo...@o2E.',
    '.oo@...o#o..',
    '.+o#...ooo#.',
    '.#.....#....',
  ]),
  stage('Last Light', [
    '.#....#..#..',
    '#22#ooo.#oo#',
    '.+o.o#ooooE.',
    '.oo#=...@o..',
    '.Soo=ooooo#.',
    '#o22#.....@.',
    '.##oo==oo*o#',
    '...#........',
  ]),
]);

export const campaigns = { classic: stages, slide: slideStages };
export type Stage = (typeof stages)[number];
