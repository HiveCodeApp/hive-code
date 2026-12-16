// Compare the repeating phase of strong transients. This is a starting
// estimate for steady-tempo songs. The player can tap or correct both fields.
export function estimateTempo(data: Float32Array, rate: number) {
  const hop = Math.round(rate / 125);
  const end = Math.min(data.length, rate * 90);
  const attacks: number[] = [];
  let bass = 0;
  let previous = 0;
  let loudest = 0;
  for (let i = 0; i + hop <= end; i += hop) {
    let energy = 0;
    for (let j = i; j < i + hop; j++) {
      bass += 0.086 * (data[j] - bass);
      energy += Math.abs(bass) + 0.25 * Math.abs(data[j]);
    }
    const attack = Math.max(0, energy - previous);
    attacks.push(attack);
    loudest = Math.max(loudest, attack);
    previous = energy * 0.7 + previous * 0.3;
  }
  const peaks: { time: number; weight: number }[] = [];
  for (let i = 0; i < attacks.length; i++) {
    if (attacks[i] <= loudest * 0.065) continue;
    const local = attacks.slice(Math.max(0, i - 5), i + 6);
    if (attacks[i] === Math.max(...local))
      peaks.push({ time: (i * hop) / rate, weight: Math.sqrt(attacks[i]) });
  }
  if (peaks.length < 6) return;

  const bins = new Float32Array(48);
  let best = 0;
  let bpm = 0;
  let phase = 0;
  for (let tempo = 70; tempo <= 180; tempo += 0.25) {
    bins.fill(0);
    for (const peak of peaks) bins[Math.round(((peak.time * tempo) / 60) * 48) % 48] += peak.weight;
    for (let i = 0; i < 48; i++) {
      // Count nearby attacks and prefer the fundamental to its double.
      let strength = 0;
      for (let j = -3; j <= 3; j++) strength += bins[(i + j + 48) % 48] * (4 - Math.abs(j));
      const score = strength / Math.sqrt(tempo);
      if (score > best) {
        best = score;
        bpm = tempo;
        phase = i / 48;
      }
    }
  }

  // Refine fractional tempos with a weighted line through the aligned hits.
  let w = 0,
    x = 0,
    y = 0,
    xx = 0,
    xy = 0;
  let firstIndex = Infinity;
  for (const { time, weight } of peaks) {
    const position = (time * bpm) / 60 - phase;
    const i = Math.round(position);
    if (Math.abs(i - position) > 0.075) continue;
    firstIndex = Math.min(firstIndex, i);
    w += weight;
    x += weight * i;
    y += weight * time;
    xx += weight * i * i;
    xy += weight * i * time;
  }
  const period = (w * xy - x * y) / (w * xx - x * x);
  if (!(period > 0)) return;
  // Keep a silent lead-in. Phase alone would insert steps before the music.
  const first = Math.max(0, (y - x * period) / w + firstIndex * period);
  return {
    bpm: Math.max(70, Math.min(180, Math.round(6000 / period) / 100)),
    first: Math.round(first * 1000) / 1000,
  };
}

export function tapTempo(times: number[]) {
  if (times.length < 3) return;
  const period = (times.at(-1)! - times[0]) / (times.length - 1);
  const bpm = Math.round(60 / period);
  if (bpm >= 60 && bpm <= 200) return { bpm, first: Math.round((times[0] % (60 / bpm)) * 1000) / 1000 };
}
