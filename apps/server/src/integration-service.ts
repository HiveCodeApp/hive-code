import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  integrationOrder,
  maxIntegrationSources,
  type IntegrationCreated,
  type IntegrationPreview,
} from '../../../packages/contracts/src/integration.ts';
import { redact } from '../../../packages/core/src/engine.ts';
import { createIntegration, previewIntegration } from '../../../packages/worker/src/integration.ts';

const action = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('preview'),
    ids: z.array(z.uuid()).min(1).max(maxIntegrationSources),
  }),
  z.strictObject({ kind: z.literal('create'), token: z.uuid() }),
]);
type Source = { id: string; path: string; base: string; updated: number; workspaceInputs?: string[] };
type Ticket = {
  token: string;
  branch: string;
  until: number;
  sources: Source[];
  preview: IntegrationPreview;
  created?: IntegrationCreated;
};
// Called only from the serialized workspace queue. Keep the exact reviewed bytes
// on this host, and never accept paths, patches or branch names from the client.
export function integrationService(resolve: (id: string) => Source, now: () => number) {
  const reviews = new Map<string, Ticket>();
  return async (
    project: string,
    body: unknown,
    session: string,
  ): Promise<IntegrationPreview | IntegrationCreated> => {
    const cmd = action.parse(body);
    for (const [key, item] of reviews) if (item.until <= now()) reviews.delete(key);
    if (cmd.kind === 'preview') {
      reviews.delete(session);
      const sources = integrationOrder(cmd.ids.map(resolve));
      const preview = await previewIntegration(project, sources);
      if (redact(preview.diff) !== preview.diff || /-----BEGIN [^\n]*PRIVATE KEY-----/.test(preview.diff))
        throw Error('Unsafe patch');
      if (!isDeepStrictEqual(integrationOrder(cmd.ids.map(resolve)), sources))
        throw Error('Workspace changed');
      if (preview.blocker || preview.conflicts.length) return preview;
      if (reviews.size >= 8) reviews.delete(reviews.keys().next().value!);
      const token = randomUUID();
      reviews.set(session, {
        token,
        branch: 'hive/review-' + randomUUID(),
        until: now() + 5 * 60000,
        sources,
        preview,
      });
      return { ...preview, token };
    }
    const ticket = reviews.get(session);
    if (!ticket || ticket.token !== cmd.token) throw Error('Preview expired');
    if (ticket.created) return ticket.created;
    const { sources, preview } = ticket;
    const guard = () => {
      if (
        ticket.until <= now() ||
        !isDeepStrictEqual(
          sources.map((s) => resolve(s.id)),
          sources,
        )
      )
        throw Error('Preview expired');
    };
    guard();
    const created = await createIntegration(project, sources, preview, ticket.branch, guard);
    ticket.created = created;
    return created;
  };
}
