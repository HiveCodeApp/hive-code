import { z } from 'zod';

const revision = z.number().int().positive();
const version = z.number().int().nonnegative();
const line = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\p{Cc}\p{Cf}\p{Surrogate}\u2028\u2029]+$/u);
const paragraph = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((v) => !/[\p{Cc}\p{Cf}\p{Surrogate}]/u.test(v.replace(/[\t\r\n]/g, '')));
const id = z.uuid();
export const memoryScopes = ['project', 'global', 'agent', 'thread', 'swarm'] as const;
export type MemoryScope = (typeof memoryScopes)[number];
export const memoryNames: Record<MemoryScope, string> = {
  global: 'Global',
  project: 'Project',
  agent: 'Specialist',
  thread: 'Thread',
  swarm: 'Swarm',
};
export const memoryLimits = { entries: 48, text: 800, profiles: 16, context: 4000, terms: 64 } as const;
const history = {
  id,
  revision,
  createdAt: version,
  updatedAt: version,
  author: z.literal('owner'),
};
const validHistory = (value: { createdAt: number; updatedAt: number }) => value.updatedAt >= value.createdAt;
const memoFields = {
  scope: z.enum(memoryScopes),
  target: id.optional(),
  text: paragraph(memoryLimits.text),
  enabled: z.boolean(),
  pinned: z.boolean(),
};
const targetMatches = (v: { scope: MemoryScope; target?: string }) =>
  Boolean(v.target) === !['global', 'project'].includes(v.scope);
export const memoryInput = z.strictObject(memoFields).refine(targetMatches);
export type MemoryInput = z.infer<typeof memoryInput>;
const memoryItem = z
  .strictObject({ ...history, ...memoFields, origin: z.literal('settings') })
  .refine(validHistory)
  .refine(targetMatches);
export type MemoryItem = z.infer<typeof memoryItem>;
function unique<T extends { id: string }>(items: T[]) {
  return new Set(items.map((x) => x.id)).size === items.length;
}
export const memorySchema = z
  .strictObject({
    version,
    enabled: z.boolean(),
    generation: version.optional(),
    items: z.array(memoryItem).max(memoryLimits.entries).refine(unique),
  })
  .refine((x) => (x.generation ?? 0) <= x.version);
export type MemoryBook = z.infer<typeof memorySchema>;
export const memoryAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('write'), version, id: id.optional(), value: memoryInput }),
  z.strictObject({ kind: z.literal('forget'), version, id }),
  z.strictObject({ kind: z.literal('toggle'), version, enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('clear'), version }),
]);
export type MemoryAction = z.infer<typeof memoryAction>;
const specialistFields = {
  name: line(48),
  instructions: paragraph(1200),
  skills: z.union([z.literal(''), paragraph(500)]),
  access: z.enum(['inherit', 'ask', 'read-only']),
  maxAgents: z.number().int().min(0).max(32),
  memory: z.boolean(),
  enabled: z.boolean(),
  preference: z
    .strictObject({
      provider: z.enum(['codex', 'claude']),
      accountId: id,
      model: z
        .string()
        .regex(/^[A-Za-z0-9][.a-zA-Z0-9_:/-]{0,95}$/)
        .optional(),
    })
    .optional(),
};
export const profileInput = z.strictObject(specialistFields);
export type ProfileInput = z.infer<typeof profileInput>;
const specialist = z.strictObject({ ...history, ...specialistFields }).refine(validHistory);
export type PersonalProfile = z.infer<typeof specialist>;
export const specialistBookSchema = z.strictObject({
  version,
  items: z
    .array(specialist)
    .max(memoryLimits.profiles)
    .refine(unique)
    .refine((items) => new Set(items.map((i) => i.name.toLowerCase())).size === items.length),
});
export type SpecialistBook = z.infer<typeof specialistBookSchema>;
export const profileAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('write'), version, id: id.optional(), value: profileInput }),
  z.strictObject({ kind: z.literal('forget'), version, id }),
]);
export type ProfileAction = z.infer<typeof profileAction>;
export const profileRef = z.strictObject({ id, revision });
export type ProfileRef = z.infer<typeof profileRef>;
export type ProfileCard = Pick<
  PersonalProfile,
  'id' | 'name' | 'revision' | 'access' | 'maxAgents' | 'preference' | 'memory'
>;
export type PersonalPolicy = {
  inheritedAsk?: true;
  workers?: Record<string, ProfileRef & Pick<ProfileInput, 'access' | 'maxAgents' | 'memory'>>;
  profile?: ProfileRef & Pick<ProfileInput, 'access' | 'maxAgents' | 'memory'>;
  // One-way omission survives subsequent local turns and upgrades.
  skip?: true;
};
export function restrictedAccess(policy?: PersonalPolicy) {
  if (policy?.profile?.access === 'read-only') return 'read-only' as const;
  if (policy?.inheritedAsk || policy?.profile?.access === 'ask') return 'ask' as const;
}
export type Recall = {
  provider: 'codex' | 'claude';
  accountId?: string;
  teamOnly?: true;
  contextVersion?: number;
  projectGeneration?: number;
  globalGeneration?: number;
  workers?: Record<string, ProfileRef[]>;
  profile?: ProfileRef;
  items: Array<{ id: string; revision: number; scope: MemoryScope }>;
};
export const dictionarySchema = z.strictObject({
  version,
  entries: z
    .array(z.strictObject({ heard: line(72), written: line(96) }))
    .max(memoryLimits.terms)
    .refine((xs) => new Set(xs.map((x) => x.heard.toLowerCase())).size === xs.length),
});
export type Dictionary = z.infer<typeof dictionarySchema>;

// Replace literal words or phrases in one pass. Never apply a replacement
// again, interpret it as a command, or treat dictionary entries as regexes.
export function spellDraft(value: string, entries: Dictionary['entries']) {
  if (!entries.length || !value) return value;
  const pairs = new Map(entries.map((x) => [x.heard.toLowerCase(), x.written]));
  const words = [...pairs.keys()]
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return value.replace(
    new RegExp('(^|[^\\p{L}\\p{M}\\p{N}_])(' + words.join('|') + ')(?=$|[^\\p{L}\\p{M}\\p{N}_])', 'giu'),
    (whole, before, word) => {
      const found = pairs.get(word.toLowerCase());
      return found === undefined ? whole : before + found;
    },
  );
}
