import type { Locator, Page } from 'playwright';

// tests/rush-browser.ts --<name> opens Agent Arcade, then runs the default export
// of tests/arcade/<name>.ts and prints the summary it returns.
export type ArcadeCheck = (arcade: {
  page: Page;
  dialog: Locator;
  search: Locator;
  grid: Locator;
  back: Locator;
  button: (name: string) => Locator;
}) => Promise<string>;
