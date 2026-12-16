// The caller separately checks that this is the unlocked Hive window, the
// exact service origin, and a direct request with no redirects.
export function renderDownload(path: string, mime: string) {
  if (mime === 'application/json') return /^\/api\/render-batch\/[0-9a-f-]{36}\/report\.json$/.test(path);
  return (
    mime === 'video/mp4' &&
    (/^\/api\/render-trial\/[0-9a-f-]{36}\/(local|remote)\.mp4$/.test(path) ||
      /^\/api\/render-batch\/[0-9a-f-]{36}\/[0-4]\.mp4$/.test(path))
  );
}
