import type { ArcadeSound } from '../sound';
export declare function createSession(sound: ArcadeSound): {
  surface: HTMLElement;
  connect(): void;
  disconnect(): void;
  setState(held: boolean, economical: boolean, volume: number): void;
  dispose(): void;
};
