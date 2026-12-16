import { z } from 'zod';

export const attachmentLimit = 8;
export const attachmentBytes = 12 * 1024 * 1024;
export const uploads = z
  .array(
    z.strictObject({
      marker: z.string().regex(/^\[(Image|File) [1-9]\d{0,3}\]$/),
      name: z
        .string()
        .min(1)
        .max(255)
        .regex(/^[^\\/\p{Cc}\p{Cf}]+$/u),
      data: z
        .string()
        .min(4)
        .max(4 * Math.ceil(attachmentBytes / 3)),
    }),
  )
  .min(1)
  .max(attachmentLimit)
  .optional();
export type Upload = NonNullable<z.infer<typeof uploads>>[number];
export type Attachment = Pick<Upload, 'marker' | 'name'> & {
  id: string;
  type: string;
  size: number;
};

// Markers are scoped to one message. Only metadata submitted with that message
// can resolve to a file, even if a user pastes a reference from another chat.
export function inTextOrder<T extends { marker: string }>(text: string, files: T[]) {
  return files
    .filter((f) => text.includes(f.marker))
    .sort((a, b) => text.indexOf(a.marker) - text.indexOf(b.marker));
}
