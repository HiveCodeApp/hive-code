import type { Locator } from 'playwright';

export async function chooseOption(trigger: Locator, value: string | { index: number }) {
  await trigger.click();
  const options = trigger.page().getByRole('listbox').getByRole('option');
  const option =
    typeof value === 'string'
      ? options.and(trigger.page().locator('[data-value=' + JSON.stringify(value) + ']'))
      : options.nth(value.index);
  await option.click();
}
