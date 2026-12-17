export const noticeTitle = 'Hive · Third-party notices';
export const licenseFile = 'assets/hive-license.txt';
export const noticeDivider = '\n\n----------------------------------------\n\n';
export type Notice = { name: string; version: string; license: string; text: string };

// The installed text file should also be readable on its own. A block can credit
// several components with identical license text. Never interpret it as markup.
export function parseNotices(source: string): Notice[] {
  const [title, ...groups] = source.trimEnd().split(noticeDivider);
  if (title !== noticeTitle || !groups.length) throw Error('Missing notice header.');
  const notices: Notice[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    const body = group.indexOf('\n\n');
    const text = group.slice(body + 2);
    if (body < 1 || !text.trim()) throw Error('Missing notice text.');
    for (const label of group.slice(0, body).split('\n')) {
      const match = /^((?:@[\w.-]+\/)?[\w.-]+)@([\w.+-]+) \(([\w().+ -]+)\)$/.exec(label);
      if (!match || seen.has(match[1] + '@' + match[2])) throw Error('Invalid notice entry.');
      const [, name, version, license] = match;
      seen.add(name + '@' + version);
      notices.push({ name, version, license, text });
    }
  }
  return notices;
}
