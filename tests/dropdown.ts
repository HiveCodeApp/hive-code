import type { Locator, Page } from 'playwright';

export async function chooseOption(trigger: Locator, value: string | { index: number }) {
  await trigger.click();
  const options = trigger.page().getByRole('listbox').getByRole('option');
  const option =
    typeof value === 'string'
      ? options.and(trigger.page().locator('[data-value=' + JSON.stringify(value) + ']'))
      : options.nth(value.index);
  await option.click();
}

/** Choose a model in Settings › Default model by its id, or Automatic with an empty id. */
export async function chooseDefaultModel(page: Page, model: string) {
  const list = page.getByRole('region', { name: 'Default model', exact: true });
  if (!model) {
    await list.getByRole('button', { name: 'Automatic', exact: true }).first().click();
    const row = list.locator('.pick-model', { hasText: 'Automatic' });
    await row.click();
    await row.and(page.locator('[aria-pressed=true]')).waitFor();
    return;
  }
  await list.getByLabel('Find a model', { exact: true }).fill(model);
  const row = list.locator('.pick-model[data-tip=' + JSON.stringify(model) + ']');
  await row.click();
  await row.and(page.locator('[aria-pressed=true]')).waitFor();
  await list.getByLabel('Find a model', { exact: true }).fill('');
}
