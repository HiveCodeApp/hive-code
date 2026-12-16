import type { Reviewer } from './index.ts';

// Older rosters use a number for a single prerequisite. Keep that wire shape
// so a one-input assignment can still be used with the earlier schema.
export function prerequisiteSlots(after: Reviewer['after']): number[] {
  if (after === undefined) return [];
  return Array.isArray(after) ? [...after].sort((a, b) => a - b) : [after];
}

export function validPrerequisites(after: Reviewer['after'], earlier: number): boolean {
  if (after === undefined) return true;
  if (!Array.isArray(after)) return Number.isInteger(after) && after > 0 && after <= earlier;
  if (after.length < 2 || after.length > earlier || new Set(after).size !== after.length) return false;
  return Array.from(after).every((slot) => Number.isInteger(slot) && slot > 0 && slot <= earlier);
}
