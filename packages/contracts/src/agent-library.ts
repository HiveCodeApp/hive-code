import { z } from 'zod';

export const agentLibraryLimits = { roles: 24, name: 40, focus: 160 } as const;

const line = (max: number) =>
  z
    .string()
    .regex(/^[^\p{Cc}\p{Cf}\u2028\u2029]+$/u)
    .trim()
    .min(1)
    .max(max);

// A role supplies only the reviewer's focus. The caller chooses who runs it.
const role = z.strictObject({
  name: line(agentLibraryLimits.name),
  focus: line(agentLibraryLimits.focus),
});

export const agentLibrarySchema = z.strictObject({
  version: z.number().int().nonnegative(),
  roles: z
    .array(role)
    .max(agentLibraryLimits.roles)
    .refine(
      (roles) => new Set(roles.map(({ name }) => name.toLowerCase())).size === roles.length,
      'Role names must be unique.',
    ),
});
export type AgentLibrary = z.infer<typeof agentLibrarySchema>;
