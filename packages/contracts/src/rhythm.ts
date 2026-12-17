// Only a task sent by the owner can authorize a pair of local files. A reply,
// a URL, or a filename produced by an agent is never used as a filesystem path.
export const rhythmIntro = 'Prepare a local music video and timed arrow map for Hive’s Rooftop Rhythm.';
export const maxVideoBytes = 250 * 1024 * 1024;
export const maxMapBytes = 256 * 1024;
export const importFolder = (id: string) => '~/Downloads/Hive Rhythm/' + id;
export const importId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function rhythmRequest(text: string) {
  if (!text.startsWith(rhythmIntro)) return;
  const id = /^~\/Downloads\/Hive Rhythm\/([\da-f-]{36})$/m.exec(text)?.[1];
  return id && importId.test(id) ? id : undefined;
}
