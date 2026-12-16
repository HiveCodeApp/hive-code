// Each segment starts at the previous exit. The centre line eases into the
// next lane, with a level tangent at both ends so adjacent pieces join.
type Segment = {
  length: number;
  width: number;
  to?: number;
  rise?: number;
  surface?: 'ice' | 'boost';
  gap?: number;
  // Red tiles and the gem line are in metres from the lane centre.
  danger?: [number, number];
  line?: number;
};

const turn = (to: number, length: number, width: number, rise = 0): Segment => ({ to, length, width, rise });
const run = (length: number, width = 4, rise = 0): Segment => ({ length, width, rise });
const ice = (length: number, width = 4, to?: number): Segment => ({ length, width, to, surface: 'ice' });
const boost = (width = 4, rise = 0): Segment => ({ length: 4, width, rise, surface: 'boost' });
const landing = (gap: number, length: number, width = 6): Segment => ({ gap, length, width });
const dodge = (left: number, right: number, line: number, length = 3): Segment => ({
  length,
  width: 12,
  danger: [left, right],
  line,
});
const left = () => dodge(-1, 6, -3.5);
const right = () => dodge(-6, 1, 3.5);
const fork = (side: -1 | 1) => dodge(-2, 2, 4 * side, 6);

function track(name: string, colors: [string, string], hint: string, ...pieces: Segment[]) {
  return { name, colors, hint, pieces };
}

export const speedways = [
  track(
    'Afterburner',
    ['#ef5920', '#ff8732'],
    'Arrows boost you forward',
    boost(),
    run(9, 4, -2),
    turn(8, 18, 4),
    turn(-5, 21, 4, 2),
    run(7),
  ),
  track(
    'High Tide',
    ['#008899', '#15b8b8'],
    'Lean into the banks',
    turn(-8, 15, 4, 2),
    turn(8, 23, 4, -4),
    turn(1, 14, 4),
    turn(-7, 14, 3.7, 2),
  ),
  track(
    'Twin Peaks',
    ['#c33b84', '#f35ea5'],
    'Brake before the crest',
    turn(5, 15, 4, 3),
    run(11, 3.7, -4),
    turn(-7, 20, 4, 3),
    boost(),
    run(12, 4, -3),
    turn(6, 20, 4),
  ),
  track(
    'Air Mail',
    ['#5746ca', '#9675fb'],
    'Ride the arrows over the gap',
    run(6),
    boost(4, 1),
    landing(3, 13),
    turn(-8, 17, 4),
    turn(5, 19, 4, -2),
    run(7, 3.1),
  ),
  track(
    'Sidewinder',
    ['#9ab522', '#cddd47'],
    'Follow the gems through the S',
    turn(7, 13, 3.7),
    turn(-6, 17, 3.7),
    turn(8, 17, 3.7),
    turn(-8, 20, 3.7),
    turn(0, 14, 3.1),
  ),
  track(
    'Double Dare',
    ['#ef6026', '#ff9c33'],
    'Two jumps · Keep your speed',
    boost(4, 1),
    landing(3, 11),
    turn(8, 16, 4, 2),
    run(5, 3.7),
    boost(3.7, 1),
    landing(4, 12),
    turn(-8, 22, 4, -3),
    run(6, 3.1),
  ),

  track(
    'First Frost',
    ['#4472d6', '#6b96f4'],
    'Ice slows entry and cuts grip',
    ice(13),
    run(6, 4),
    turn(-7, 16, 4),
    ice(10, 4),
    turn(5, 20, 4),
  ),
  track(
    'Blue Drift',
    ['#5349b9', '#8574e4'],
    'Steer early on ice',
    turn(7, 14, 4),
    ice(18, 4, -2),
    run(5),
    ice(17, 4, -8),
    turn(3, 18, 3.7),
  ),
  track(
    'Snow Line',
    ['#047e89', '#15a99b'],
    'Brake on the dark tiles',
    ice(10, 4),
    turn(8, 14, 3.7, 2),
    ice(13, 3.7),
    turn(-5, 20, 4, -3),
    ice(12, 3.1),
    run(6, 3.1),
  ),
  track(
    'Polar Plunge',
    ['#a343ac', '#d271d9'],
    'Line up before the drop',
    turn(-7, 16, 4, 2),
    boost(),
    run(10, 4, -4),
    ice(18, 4, 2),
    turn(8, 15, 3.7),
    ice(14, 3.7),
  ),
  track(
    'Thin Ice',
    ['#3358ae', '#577ad2'],
    'Small tilts on the narrow ice',
    turn(6, 14, 3.7),
    ice(12, 2.8),
    turn(-7, 18, 4),
    ice(14, 2.5),
    turn(4, 17, 3.7, 2),
    ice(10, 2.4),
  ),
  track(
    'Aurora Run',
    ['#00887e', '#34c3a4'],
    'Countersteer through the glacier',
    ice(16, 4, -7),
    ice(23, 4, 7),
    turn(2, 12, 3.7),
    boost(3.7, 1),
    landing(3, 10),
    ice(19, 4, -7),
    turn(4, 16, 3.7),
  ),

  track(
    'Red Alert',
    ['#3f51ae', '#6983eb'],
    'Avoid the red X tiles',
    run(7, 12),
    right(),
    run(14, 12),
    left(),
    run(12, 12),
    fork(-1),
    run(9, 12),
  ),
  track(
    'Split Signal',
    ['#178655', '#36b572'],
    'Pick a side around each X',
    run(7, 12),
    fork(1),
    run(8, 12),
    turn(7, 16, 4),
    run(7, 12),
    fork(-1),
    run(9, 12),
    turn(-5, 18, 4),
  ),
  track(
    'Switchboard',
    ['#7035b1', '#a367dd'],
    'Weave between the X tiles',
    run(6, 12),
    left(),
    run(10, 12),
    right(),
    run(10, 12),
    left(),
    run(10, 12),
    right(),
    run(8, 12),
    turn(-6, 14, 3.7),
  ),
  track(
    'Black Ice',
    ['#334f83', '#536fae'],
    'Leave the ice on a safe line',
    run(6, 12),
    right(),
    ice(13, 12),
    fork(1),
    run(10, 12),
    left(),
    ice(12, 12),
    left(),
    run(8, 12),
    turn(7, 15, 3.7),
  ),
  track(
    'Fire Escape',
    ['#ce4c21', '#f88c2d'],
    'Brake after landing',
    boost(4, 1),
    landing(4, 14, 8),
    left(),
    run(9, 12),
    turn(-7, 15, 4, -2),
    run(7, 12),
    right(),
    run(11, 12),
    fork(-1),
    run(9, 12),
  ),
  track(
    'Overdrive',
    ['#8c307e', '#d04ca6'],
    'Boost · Drift · Dodge the Xs',
    turn(7, 14, 3.7, 2),
    boost(3.7, 1),
    landing(4, 12),
    turn(-6, 20, 4, -3),
    ice(15, 4, 0),
    run(8, 12),
    right(),
    run(11, 12),
    left(),
    run(8, 12),
    turn(8, 17, 3.1),
    ice(10, 3.1),
  ),
];
