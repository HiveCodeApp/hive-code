/** Each computer's page has an address of its own, and with it its own storage. What the
    owner chose for the look and feel of Hive goes along. Nothing about a chat or project does. */
export const lookKeys = [
  'hive.theme',
  'hive.chatText',
  'hive.runsOn',
  'hive.readAloudVoice',
  'hive.voice.pause',
  'hive.shortcuts.v1',
];
/** Turning these off removes the key. An empty value carries that choice to the next page. */
export const clearedLookKeys = ['hive.readAloudVoice'];
/** Marks a file that follows every change. An older file was only written when the window
    changed project or computer, so it can hold choices the owner has since replaced. */
export const lookMark = 'hive.look';

export function pageLook(storage: Pick<Storage, 'getItem'>) {
  const look: Record<string, string> = {};
  for (const key of lookKeys) {
    const value = storage.getItem(key);
    if (value !== null) look[key] = value;
    else if (clearedLookKeys.includes(key)) look[key] = '';
  }
  return look;
}
