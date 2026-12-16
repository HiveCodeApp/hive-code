import type { ArcadeSound } from '../sound';
import { beat, type Song, type VideoSong } from './songs.ts';
import { sampleRate } from './music.ts';

type Playback = { time: () => number; stop: () => void };

// Cache just the selected track while the game is open. Stopping a pending
// start must also revoke its callback, including when docking or going offline.
export class Player {
  private worker?: Worker;
  private track?: { song: Song; buffer: AudioBuffer };
  private playback?: Playback;

  time() {
    return this.playback?.time();
  }

  video(sound: ArcadeSound, song: VideoSong, offset: number, media: HTMLVideoElement, fail: () => void) {
    this.stop();
    const started = performance.now();
    let active = true;
    let playing = false;
    media.currentTime = Math.max(0, offset);
    if (offset < 0) {
      sound.enable();
      for (let i = 0; i * beat(song) < -offset - 0.01; i++) sound.cue('count', i * beat(song));
    }
    this.playback = {
      time() {
        const intro = offset + (performance.now() - started) / 1000;
        if (intro < 0) return intro;
        if (media.muted !== !sound.volume) media.muted = !sound.volume;
        if (media.volume !== sound.volume / 100) media.volume = sound.volume / 100;
        if (!playing) {
          playing = true;
          void media.play().catch(() => {
            if (active) fail();
          });
        }
        // Buffering stops the chart too. Never award a miss for decode latency.
        return media.ended ? song.seconds : media.currentTime;
      },
      stop() {
        active = false;
        media.pause();
        sound.stop();
      },
    };
    this.time();
  }

  play(sound: ArcadeSound, song: Song, offset: number) {
    this.stop();
    const bus = sound.musicBus();
    const silent = () => {
      const started = performance.now();
      this.playback = { time: () => offset + (performance.now() - started) / 1000, stop: () => {} };
    };
    if (!bus) return silent();
    const { ctx, output } = bus;
    const start = (buffer: AudioBuffer) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const level = ctx.createGain();
      source.connect(level).connect(output);
      const at = ctx.currentTime + 0.035;
      level.gain.setValueAtTime(0, at);
      level.gain.linearRampToValueAtTime(1, at + 0.012);
      source.start(at, Math.max(0, offset + 4 * beat(song)));
      this.playback = {
        time() {
          // Judge against the samples reaching the speakers, including the
          // output buffer. Avoid extrapolating a suspended device clock.
          const stamp = ctx.getOutputTimestamp?.();
          const heard =
            stamp?.performanceTime && stamp.contextTime !== undefined && ctx.state === 'running'
              ? stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000
              : ctx.currentTime - (ctx.outputLatency || 0);
          return offset + Math.max(0, Math.min(heard, ctx.currentTime) - at);
        },
        stop() {
          level.gain.cancelScheduledValues(ctx.currentTime);
          level.gain.setTargetAtTime(0, ctx.currentTime, 0.004);
          source.stop(ctx.currentTime + 0.024);
        },
      };
    };
    if (this.track?.song === song) return start(this.track.buffer);
    this.track = undefined;
    try {
      const worker = new Worker(new URL('./synth.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer>>) => {
        if (this.worker !== worker) return;
        this.stop();
        const buffer = ctx.createBuffer(1, data.length, sampleRate);
        buffer.copyToChannel(data, 0);
        this.track = { song, buffer };
        start(buffer);
      };
      worker.onerror = () => {
        if (this.worker !== worker) return;
        this.stop();
        silent();
      };
      worker.postMessage(song.id);
    } catch {
      silent();
    }
  }

  stop() {
    this.worker?.terminate();
    this.worker = undefined;
    this.playback?.stop();
    this.playback = undefined;
  }
}
