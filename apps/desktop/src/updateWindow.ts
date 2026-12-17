import { captionWidth, captionHeight } from './caption.ts';
import { z } from 'zod';
import { loadingArt } from '../../shared/updateArt.ts';

const bounds = z.object({
  x: z.int(),
  y: z.int(),
  width: z.int().positive(),
  height: z.int().positive(),
});
const windowState = bounds.extend({
  normal: bounds.optional(),
  scrollTop: z.int().nonnegative().optional(),
  maximized: z.boolean(),
  dark: z.boolean(),
});
export type UpdateWindow = z.infer<typeof windowState>;
export function restoreWindow(raw?: string) {
  if (!raw) return;
  try {
    return windowState.parse(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function restoreThread(id?: string, scrollTop?: number) {
  if (!id || !z.uuid().safeParse(id).success) return '';
  return '/#' + id + (scrollTop === undefined ? '' : '@' + scrollTop);
}

export function updatePage(dark: boolean) {
  return `<!doctype html><html><head><title>Hive</title>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <style>
      body { margin:0; height:100vh; display:grid; place-items:center; background:${dark ? '#151619' : '#fffefa'}; }
      body::before { content:''; position:fixed; inset:0 ${captionWidth}px auto 0; height:${captionHeight}px; app-region:drag; }
      svg { width:min(340px,100%); }
      @media (prefers-reduced-motion:reduce) { .bee { display:none } }
    </style></head>
    <body><svg viewBox="0 0 340 160" role="img" aria-label="Updating Hive">${loadingArt}</svg></body></html>`;
}
