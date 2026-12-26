import { test, expect } from './fixtures.js';

const DARK_BG = 'rgb(23, 25, 28)';
const LIGHT_BG = 'rgb(255, 255, 255)';
const NAMES = { system: 'Match system', light: 'Light', dark: 'Dark', sky: 'Sky', violet: 'Violet', midnight: 'Midnight' };
const option = (page, theme) => page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: NAMES[theme], exact: true });
const choose = (page, theme) => option(page, theme).click();
const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('theme is the first item of the General tab', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.locator('.page-body h2').first()).toHaveText('Display');
  await expect(page.locator('.page-body h3').first()).toHaveText('Theme');
});

test('theme changes the colors as soon as it is chosen and persists after a reload; "match system" follows the device setting', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/settings');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  expect(await background(page)).toBe(LIGHT_BG);

  try {
    await choose(page, 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(() => background(page)).toBe(DARK_BG);

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(option(page, 'dark')).toBeChecked();
    expect(await background(page)).toBe(DARK_BG);

    await page.emulateMedia({ colorScheme: 'dark' });
    await choose(page, 'light');
    await expect.poll(() => background(page)).toBe(LIGHT_BG);

    await choose(page, 'system');
    await expect.poll(() => background(page)).toBe(DARK_BG);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => background(page)).toBe(LIGHT_BG);
  } finally {
    await page.request.put('/api/settings', { data: { theme: 'system' } });
  }
});

const FIXED_THEMES = [
  ['sky', 'rgb(255, 255, 255)'],
  ['violet', 'rgb(255, 255, 255)'],
  ['midnight', 'rgb(19, 26, 38)'],
];
const accent = (page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());

test('sky, violet and midnight keep their own colors whatever the device setting is', async ({ page }) => {
  await page.goto('/settings');
  try {
    for (const [theme, bg] of FIXED_THEMES) {
      await choose(page, theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const seen = [];
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await expect.poll(() => background(page)).toBe(bg);
        seen.push(await accent(page));
      }
      expect(seen[0]).toBe(seen[1]);
    }
    expect(await accent(page)).toBe('#7aa7f0');
    await choose(page, 'sky');
    await expect.poll(() => accent(page)).toBe('#2563b8');
  } finally {
    await page.request.put('/api/settings', { data: { theme: 'system' } });
  }
});

test('each theme sample shows the colors of that theme, not of the theme in use, and can be chosen with the keyboard', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/settings');
  const chipColors = () =>
    page.evaluate(() => [...document.querySelectorAll('.theme-chip')].map((el) => [el.dataset.theme, getComputedStyle(el).backgroundColor]));
  const expected = [
    ['light', LIGHT_BG],
    ['dark', DARK_BG],
    ['light', LIGHT_BG],
    ['dark', DARK_BG],
    ...FIXED_THEMES,
  ];
  try {
    await expect.poll(chipColors).toEqual(expected);
    await choose(page, 'midnight');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
    expect(await chipColors()).toEqual(expected);

    await option(page, 'midnight').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'violet');
    await expect(option(page, 'violet')).toBeChecked();
  } finally {
    await page.request.put('/api/settings', { data: { theme: 'system' } });
  }
});
