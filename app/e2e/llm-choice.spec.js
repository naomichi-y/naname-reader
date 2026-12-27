import { test, expect, chooseLlm } from './fixtures.js';

const summaryIcon = (page) => page.locator('.preview').getByRole('button', { name: 'Summarize in Japanese' });
const translationIcon = (page) => page.locator('.preview').getByRole('button', { name: 'Show Japanese translation' });

test('with nothing chosen the summary and translation icons are hidden; choosing a model and an engine in the settings shows them, and "Do not use" hides them again', async ({ page, app }) => {
  chooseLlm(app.db, 'none', 'none');
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');
  await expect(page.locator('.preview').getByRole('button', { name: 'Add bookmark' })).toBeVisible();
  await expect(summaryIcon(page)).toHaveCount(0);
  await expect(translationIcon(page)).toHaveCount(0);

  await page.goto('/settings');
  const provider = page.getByLabel('Provider');
  const engine = page.getByLabel('Translation engine');
  await expect(provider).toHaveValue('none');
  await expect(page.getByLabel('LLM model')).toHaveCount(0);
  await expect(engine).toHaveValue('none');
  await expect(engine.locator('option[value="llm"]')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Test' })).toHaveCount(0);

  await provider.selectOption('bedrock');
  await page.getByLabel('LLM model').selectOption('global.anthropic.claude-sonnet-5-6');
  await expect(engine.locator('option[value="llm"]')).toBeEnabled();
  await expect(engine).toHaveValue('none');
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await expect(summaryIcon(page)).toBeVisible();
  await expect(translationIcon(page)).toHaveCount(0);

  await page.goto('/settings');
  await page.getByLabel('Translation engine').selectOption('llm');
  await expect(page.getByRole('button', { name: 'Test' })).toHaveCount(2);
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await expect(translationIcon(page)).toBeVisible();

  await page.goto('/settings');
  await page.getByLabel('Provider').selectOption('none');
  await expect(page.getByLabel('Translation engine')).toHaveValue('none');
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');
  await expect(summaryIcon(page)).toHaveCount(0);
  await expect(translationIcon(page)).toHaveCount(0);
});

test('when the chosen model can no longer be used, the settings say so until another model is chosen', async ({ page, app }) => {
  chooseLlm(app.db, 'global.anthropic.claude-gone');
  await page.goto('/settings');
  const alert = page.getByText('The model that was chosen (global.anthropic.claude-gone) can no longer be used');
  await expect(alert).toBeVisible();
  await expect(page.getByLabel('Provider')).toHaveValue('none');
  const left = async (locator) => (await locator.boundingBox()).x;
  expect(await left(alert), 'the message lines up with the choices above it').toBeCloseTo(await left(page.getByLabel('Provider')), 0);

  await page.getByLabel('Provider').selectOption('bedrock');
  await page.getByLabel('LLM model').selectOption('global.anthropic.claude-sonnet-5-6');
  await expect(alert).toHaveCount(0);
});

test('the choices in the General tab are listed in name order, with "Do not use" first', async ({ page }) => {
  await page.goto('/settings');
  const options = (label) => page.getByLabel(label).locator('option').allTextContents();
  await expect(page.getByLabel('Translation engine')).toBeVisible();
  expect(await options('Display language')).toEqual(['English', '日本語']);
  expect(await options('Translation language')).toEqual(['English', 'Japanese']);
  expect(await options('Provider')).toEqual(['Do not use', 'Amazon Bedrock', 'Anthropic (API key required)', 'OpenAI (API key required)']);
  expect(await options('Translation engine')).toEqual(['Do not use', 'DeepL (no API key set)', 'Google Cloud Translation (no API key set)', 'LLM']);
});

test('a long unbroken string in the error of "Test" wraps instead of making a narrow screen scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.route('**/api/settings/test', (route) => route.fulfill({ json: { ok: false, message: `https://example.com/${'a'.repeat(200)}` } }));
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Test' }).first().click();
  await expect(page.getByText('https://example.com/aaa')).toBeVisible();
  const overflow = await page.locator('.page-body').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBe(0);
});
