import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { origin } from './fixture.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');

test('desktop and mobile checkout in an isolated session', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const width of [1440, 390]) {
      const mobile = width < 700;
      const page = await browser.newPage({ viewport: { width, height: mobile ? 844 : 900 } });
      page.setDefaultTimeout(9500);
      page.on('pageerror', (error) => console.error(error.message));
      page.on('response', (r) => {
        if (r.status() >= 400) console.log(r.status(), r.url());
      });
      const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
      const shot = (name) => page.screenshot({ path: join(tmpdir(), 'twiggy-' + name + width + '.png') });
      await page.goto(origin, { waitUntil: 'networkidle' });
      await shot('home');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await click('Dosa');
      await page.locator('.dish button').first().waitFor();
      await page.waitForLoadState('networkidle');
      await shot('menu');
      await click('Add');
      await page.locator('.answer').last().waitFor();
      if (mobile) await click('Open cart');
      await click('Review order');
      await page.locator('.actions').waitFor();
      await shot('review');
      await click('Yes, place order');
      await click('Track order');
      await page.locator('.order').first().waitFor();
      assert.equal(await page.locator('.order').count(), 1);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('account creation, preference editing, sign out and sign in', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
    const fill = async () => {
      await page.getByLabel('Email').fill('browser@example.com');
      await page.getByLabel('Password').fill('test-account-only');
    };
    await page.goto(origin, { waitUntil: 'networkidle' });
    await click('Account');
    await click('Create an account');
    await fill();
    await page.getByLabel('peanut').check();
    await click('Create account');
    await page.getByText('No peanut').first().waitFor();
    await click('Edit');
    await page.getByLabel('Default budget').fill('650');
    await click('Save preferences');
    await page
      .getByText(/650 budget/)
      .first()
      .waitFor();
    await click('Account');
    await click('Sign out');
    await page.getByText('Save your chats', { exact: true }).waitFor();
    await click('Account');
    await fill();
    await click('Sign in');
    await page
      .getByText(/650 budget/)
      .first()
      .waitFor();
    await page.reload();
    await page.getByText('No peanut').first().waitFor();
  } finally {
    await browser.close();
  }
});
