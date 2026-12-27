import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { backend, origin } from './fixture.mjs';
import { readFile } from 'node:fs/promises';
import { dishPhoto } from '../app/dishPhoto.ts';

// No external inference, including when Next loads a local .env file.
process.env.GEMINI_API_KEY = '';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');

test('each base recipe has a distinct local JPEG and variants reuse it', async () => {
  const catalog = JSON.parse(await readFile(new URL('../../dataset/twiggy_genie_v1/dishes.json', import.meta.url)));
  const recipes = new Set(catalog.map(d => d.name.replace(/ \((Small|Regular|Large|Special|Combo)\)$/, '')));
  assert.equal(recipes.size, 46);
  const photos = new Set();
  for (const recipe of recipes) {
    const src = dishPhoto(recipe);
    for (const variant of ['Small', 'Regular', 'Large', 'Special', 'Combo']) {
      assert.equal(dishPhoto(recipe + ' (' + variant + ')'), src);
    }
    const data = await readFile(new URL('../public' + src, import.meta.url));
    assert.equal(data.readUInt16BE(0), 0xffd8, src);
    photos.add(data.toString('base64'));
  }
  assert.equal(photos.size, recipes.size);
  for (const { name } of catalog) {
    assert.equal(dishPhoto(name), dishPhoto(name.replace(/ \((Small|Regular|Large|Special|Combo)\)$/, '')));
  }
});

test('dictation supplies food hints and preserves spoken constraints across alternatives', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      window.SpeechRecognitionPhrase = class {
        constructor(phrase, boost) { Object.assign(this, { phrase, boost }); }
      };
      window.SpeechRecognition = class {
        static async available() { return 'downloadable'; }
        static async install({ langs }) { return window.retry && langs[0] === 'en-IN'; }
        phrases = [];
        start() { window.rec = this; }
        abort() {}
      };
    });
    await page.goto(origin, { waitUntil: 'networkidle' });
    const settings = page.getByRole('button', { name: 'Genie preferences', exact: true }).first();
    await settings.click();
    await page.getByRole('button', { name: 'Download Indian English for offline dictation' }).click();
    await page.getByText(/did not finish installing/).waitFor();
    await page.getByLabel('Close', { exact: true }).click();
    assert.equal(await page.getByText('Retry speech pack download').count(), 0);
    page.once('dialog', dialog => dialog.accept());
    await page.getByLabel('Dictate message').click();
    assert.equal(await page.evaluate(() => !!window.rec.processLocally), false);
    await page.getByLabel('Stop listening').click();
    await settings.click();
    await page.evaluate(() => { window.retry = true; });
    await page.getByText('Retry speech pack download').click();
    await page.getByText(/On-device speech recognition is ready/).waitFor();
    await page.getByLabel('Close', { exact: true }).click();
    await page.getByLabel('Dictate message').click();
    assert.deepEqual(await page.evaluate(() => [
      window.rec.lang, window.rec.maxAlternatives, window.rec.processLocally,
      window.rec.phrases.some(p => p.phrase === 'dosa' && p.boost > 0),
    ]), ['en-IN', 5, true, true]);
    await page.evaluate(() => {
      const old = window.rec;
      old.onerror({ error: 'phrases-not-supported' });
      old.onend();
    });
    assert.equal(await page.evaluate(() => window.rec.phrases.length), 0);
    assert.equal(await page.evaluate(() => window.rec.processLocally), true);
    const emit = (alternatives, final = true) => page.evaluate(({ alternatives, final }) => {
      const result = alternatives.map(([transcript, confidence]) => ({ transcript, confidence }));
      result.isFinal = final;
      window.rec.onresult({ results: [result] });
    }, { alternatives, final });
    const input = page.getByLabel('Message Genie');
    const top = ['Order dose under 200', 0.87];
    const dish = ['Order dosa under 200', 0.83];
    await emit([top, dish], false);
    assert.equal(await input.inputValue(), top[0]);
    await emit([top, ['Order dosa under 300', 0.86], ['Order dosa under 200', 0.32]]);
    assert.equal(await input.inputValue(), top[0]);
    await emit([top, dish]);
    assert.equal(await input.inputValue(), dish[0]);
    await emit([['No peanuts', 0.8], ['Add paneer', 0.79]]);
    assert.equal(await input.inputValue(), 'No peanuts');
    const unclear = ['So just under 300 uses', 0.82];
    await emit([unclear, ['Suggest under 500 dishes', 0.8]]);
    assert.equal(await input.inputValue(), unclear[0]);
    await emit([unclear, ['Suggest under 300 dishes', 0.8]]);
    assert.equal(await input.inputValue(), 'Suggest under 300 dishes');
    await emit([unclear]);
    await page.getByRole('button', { name: /Did you mean.*Suggest dishes under ₹300/ }).click();
    assert.equal(await input.inputValue(), 'Suggest dishes under ₹300');
    assert.equal(await page.locator('.bubble').count(), 0);
    await page.route('**/api/web/guest', route => route.fulfill({
      status: 503, json: { error: 'Service unavailable' },
    }));
    await page.getByLabel('Send message').click();
    await page.getByText('Service unavailable').waitFor();
    assert.equal(await input.inputValue(), 'Suggest dishes under ₹300');
  } finally { await browser.close(); }
});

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
      if (mobile) {
        await click('Open chats');
        const drawer = page.getByRole('dialog');
        assert.equal(await drawer.getByRole('button', { name: 'Account' }).count(), 1);
        assert.equal(await drawer.getByRole('button', { name: 'My orders' }).count(), 1);
        await click('Close');
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await click('Dosa');
      await page.locator('.dish button').first().waitFor();
      await page.waitForLoadState('networkidle');
      const loadedPhoto = async selector => {
        const img = page.locator(selector).first();
        await img.scrollIntoViewIfNeeded();
        await img.evaluate(el => el.decode());
        return img.getAttribute('src');
      };
      const selected = await loadedPhoto('.dish img');
      assert.match(selected, /^\/food\/dishes\/(mysore-)?masala-dosa\.jpg$/);
      await shot('menu');
      await click('Add');
      await page.locator('.answer').last().waitFor();
      await page.waitForLoadState('networkidle');
      await page.reload({ waitUntil: 'networkidle' });
      if (mobile) await click('Open cart');
      assert.equal(await loadedPhoto('.item img:visible'), selected);
      await click('Review order');
      await page.locator('.actions').waitFor();
      await shot('review');
      const guestReview = await page.locator('.review').innerText();
      assert.equal(await loadedPhoto('.review img'), selected);
      await click('Yes, place order');
      const dialog = page.getByRole('dialog', { name: 'Your cart is saved' });
      await dialog.waitFor();
      assert.ok((await dialog.innerText()).includes("Please log in or sign up first to place your order. Don't worry—we've saved your cart details."));
      assert.equal(await page.locator('.trackOrder').count(), 0);
      const email = 'restore' + width + '@example.com';
      const password = 'isolated test passphrase';
      if (mobile) {
        const signup = await fetch(backend + '/api/auth/signup', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, city: 'Bengaluru', address: 'Saved delivery address', diet: 'veg' }),
        });
        assert.equal(signup.status, 201);
      }
      await click(mobile ? 'Log In' : 'Sign Up');
      await page.getByLabel('Email').fill(email);
      if (mobile) {
        await page.getByLabel('Password').fill('wrong');
        await click('Sign in');
        await page.getByRole('dialog').getByText('Invalid email or password.').waitFor();
      }
      await page.getByLabel('Password').fill(password);
      await click(mobile ? 'Sign in' : 'Create account');
      await page.getByText('Review restored cart', { exact: true }).waitFor();
      const restored = await page.locator('.review').innerText();
      assert.match(guestReview, /₹[\d,]+/);
      assert.deepEqual(restored.match(/₹[\d,]+/g), guestReview.match(/₹[\d,]+/g));
      if (mobile) assert.match(restored, /Saved delivery address/);
      await click('Yes, place order');
      await page.getByRole('status').filter({ hasText: 'Waiting for the restaurant' }).waitFor();
      await click('Track order');
      const trackDialog = page.getByRole('dialog', { name: 'Track order' });
      await trackDialog.waitFor();
      const trackCard = trackDialog.locator('.trackOrder');
      await trackCard.waitFor();
      assert.equal(await trackDialog.locator('.order').count(), 0);
      assert.equal(await trackCard.locator('.trackDish img').count(), 1);
      assert.match(await trackCard.locator('.trackDish img').first().getAttribute('src'), /^\/food\/.+\.jpg$/);
      assert.equal(await loadedPhoto('.trackDish img'), selected);
      assert.ok((await trackCard.locator('.trackMeta .restaurantName').innerText()).trim().length > 0);
      const trackText = await trackCard.innerText();
      assert.match(trackText, /ORD_[A-F0-9-]{36}/);
      assert.match(trackText, /₹\s?\d/);
      await trackDialog.getByRole('status').filter({ hasText: 'Waiting for the restaurant' }).waitFor();
      await shot('track');
      await click('Close');
      if (mobile) await click('Open chats');
      await click(mobile ? 'My orders' : 'Orders');
      await page.locator('.order').first().waitFor();
      assert.equal(await loadedPhoto('.order img'), selected);
      assert.equal(await page.locator('.order').count(), 1);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('a Chennai guest cart can switch a Bengaluru login or keep a new Bengaluru account', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const login of [true, false]) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.setDefaultTimeout(12000);
      const click = name => page.getByRole('button', { name, exact: true }).first().click();
      const email = login ? 'city-login@example.com' : 'city-signup@example.com';
      const password = 'isolated city test account';
      if (login) {
        const signup = await fetch(backend + '/api/auth/signup', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, city: 'Bengaluru', diet: 'veg' }),
        });
        assert.equal(signup.status, 201);
      }
      await page.goto(origin, { waitUntil: 'networkidle' });
      await click('Deliver to Bengaluru');
      await page.getByLabel('Delivery city').selectOption('Chennai');
      await click('Save preferences');
      await page.getByText('Chennai', { exact: true }).first().waitFor();
      await page.getByLabel('Message Genie').fill('Show menu R006');
      await click('Send message');
      await click('Add');
      await click('Review order');
      await click('Yes, place order');
      await click(login ? 'Log In' : 'Sign Up');
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password').fill(password);
      if (!login) await page.getByLabel('Delivery city').selectOption('Bengaluru');
      await click(login ? 'Sign in' : 'Create account');
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await page.waitForLoadState('networkidle');
      assert.equal(await dialog.getByText('Retry restore').count(), 0, await dialog.innerText());
      await dialog.getByText(/guest cart is in Chennai/).waitFor();
      await page.reload({ waitUntil: 'networkidle' });
      if (login) {
        await page.getByLabel('Delivery address in Chennai').fill('42 Beach Road, Chennai');
        await click('Save Chennai address and restore cart');
        await page.getByText('Review restored cart').waitFor();
        assert.match(await page.locator('.review').innerText(), /42 Beach Road, Chennai/);
        await page.getByRole('button', { name: 'Yes, place order' }).waitFor();
      } else {
        await click('Keep Bengaluru and discard guest cart');
        await dialog.waitFor({ state: 'hidden' });
      }
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(await dialog.count(), 0);
      assert.equal(await page.getByText('Restore saved guest cart').count(), 0);
      assert.equal(await page.locator('.item').count(), login ? 1 : 0);
      await page.getByRole('button', { name: login ? 'Deliver to Chennai' : 'Deliver to Bengaluru' }).waitFor();
      await page.close();
    }
  } finally { await browser.close(); }
});

test('a saved cart at a different venue needs an explicit choice before replacement', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const click = name => page.getByRole('button', { name, exact: true }).first().click();
    const email = 'cart-conflict@example.com', password = 'test account conflict';
    const signup = await fetch(backend + '/api/auth/signup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, city: 'Bengaluru', diet: 'veg' }),
    });
    const { token } = await signup.json();
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const accountCart = async () => (await fetch(backend + '/api/cart', { headers })).json();
    const saved = await fetch(backend + '/api/cart/items', {
      method: 'POST', headers, body: JSON.stringify({ dish_id: 'D0001', quantity: 2 }),
    });
    assert.equal(saved.status, 200);
    await page.goto(origin, { waitUntil: 'networkidle' });
    const send = async text => {
      await page.getByLabel('Message Genie').fill(text);
      await click('Send message');
    };
    await send('Show menu R019');
    await page.locator('.dish button').first().click();
    await page.getByRole('button', { name: 'Review order' }).waitFor();
    await send('place my order');
    await click('Log In');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await click('Sign in');
    await page.getByText(/Which cart would you like to keep/).waitFor();
    assert.equal((await accountCart()).items[0].quantity, 2);
    await page.reload({ waitUntil: 'networkidle' });
    await click('Retry restore');
    await click('Replace account cart with guest cart');
    await page.getByText('Review restored cart').waitFor();
    assert.equal((await accountCart()).restaurant_id, 'R019');
    assert.deepEqual((await (await fetch(backend + '/api/orders', { headers })).json()).orders, []);
  } finally { await browser.close(); }
});

test('account creation, preference editing, sign out and sign in', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
    const fill = async () => {
      await page.getByLabel('Email').fill('browser@example.com');
      await page.getByLabel('Password').fill('test-account-only');
    };
    await page.goto(origin, { waitUntil: 'networkidle' });
    assert.equal(await page.getByRole('button', { name: 'Account' }).count(), 1);
    assert.equal(await page.getByRole('button', { name: /^(My orders|Orders)$/ }).count(), 1);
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
    const otherTab = await context.newPage();
    await otherTab.goto(origin, { waitUntil: 'networkidle' });
    await otherTab.getByText('No peanut').first().waitFor();
    await click('Account');
    await page.getByRole('dialog').getByText('browser@example.com', { exact: true }).waitFor();
    await click('Sign out');
    await otherTab.getByText('Save your chats', { exact: true }).waitFor();
    await otherTab.close();
    await page.getByText('Save your chats', { exact: true }).waitFor();
    await click('Account');
    await fill();
    await page.getByLabel('Password').fill('wrong');
    await click('Sign in');
    await page.getByRole('dialog').getByText('Invalid email or password.').waitFor();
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

test('prices, missing dish and nearby restaurant selection', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    page.setDefaultTimeout(15000);
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.getByLabel('Message Genie').fill('order samosa');
    await page.getByLabel('Send message').click();
    await page.getByText(/No matches for "samosa"/).waitFor();
    await page.getByRole('button', { name: 'Browse menu' }).first().click();
    await page.getByText('See nearby restaurants').click();
    const entry = page.locator('.directory button').first();
    await entry.waitFor();
    assert.match(await entry.innerText(), /km/);
    const name = await entry.locator('strong').innerText();
    await page.screenshot({ path: join(tmpdir(), 'twiggy-nearby.png') });
    await entry.click();
    await page.locator('.dish').first().waitFor();
    assert.equal(await page.locator('h3.restaurantName').innerText(), name);
    const prices = await page.locator('.dish .row b').allInnerTexts();
    assert.ok(prices.length && prices.every(p => /^\u20b9[\d,]+$/.test(p)));
    await page.screenshot({ path: join(tmpdir(), 'twiggy-restaurant.png') });
    await page.locator('.dish button').first().click();
    await page.locator('.item').first().waitFor();
    assert.match(await page.locator('.item').first().innerText(), /\u20b9\d/);
    assert.doesNotMatch(await page.locator('body').innerText(), /\?\d/);
  } finally {
    await browser.close();
  }
});

test('older menu choice asks before switching restaurants', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
    page.setDefaultTimeout(15000);
    const click = name => page.getByRole('button', { name, exact: true }).first().click();
    const type = async text => {
      await page.getByLabel('Message Genie').fill(text);
      await click('Send message');
    };
    await page.goto(origin, { waitUntil: 'networkidle' });
    await click('Browse menu');
    await click('See nearby restaurants');
    await page.locator('.directory button').filter({ hasText: 'Sweet Corner 85' }).click();
    const sweet = page.locator('.results').first();
    await sweet.locator('.dish').nth(22).waitFor();
    await page.locator('.directory button').filter({ hasText: 'Desi Cafe 55' }).click();
    await page.locator('.results').nth(1).locator('.dish').nth(16).getByRole('button').click();
    await page.locator('.item').filter({ hasText: 'Fruit Custard' }).waitFor();
    await type('add 23th item( idli sambar (combo))');
    await page.getByText('Replace cart', { exact: true }).waitFor();
    await type('23rd item');
    await page.locator('.answer').filter({ hasText: 'Replace the entire cart' }).nth(1).waitFor();
    await page.screenshot({ path: join(tmpdir(), 'twiggy-switch.png') });
    await click('Keep my cart');
    await page.getByText(/Kept your current cart/).waitFor();
    await sweet.locator('.dish').nth(22).getByRole('button').click();
    await click('Replace cart');
    await page.locator('.item').filter({ hasText: 'Idli Sambar' }).waitFor();
    assert.equal(await page.locator('.item').count(), 1);
    assert.equal(await page.locator('.item').filter({ hasText: 'Fruit Custard' }).count(), 0);
  } finally {
    await browser.close();
  }
});

test('dictation creates a draft and read-aloud uses the visible chat reply', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      let attempt = 0;
      window.SpeechRecognition = class {
        start() {
          if (attempt++ === 0) {
            for (const transcript of ['Or', 'Order', 'Order Do', 'Order Dosa', 'Order Dosa']) {
              this.onresult({ results: [[{ transcript }]] });
            }
          } else {
            this.onresult({ results: [[{ transcript: 'mujhe' }], [{ transcript: ' dosa chahiye' }]] });
          }
          this.onend();
        }
        abort() {}
      };
      Object.defineProperty(window,'speechSynthesis',{value:{
        cancel() {}, speak(value) { window.spoken = value.text; value.onend(); },
      }});
    });
    page.once('dialog', dialog => dialog.accept());
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.getByLabel('Message Genie').fill('Please');
    await page.getByRole('button', { name: 'Dictate message' }).click();
    assert.equal(await page.getByLabel('Message Genie').inputValue(), 'Please Order Dosa');
    assert.equal(await page.locator('.bubble').count(), 0);
    await page.getByLabel('Message Genie').fill('');
    await page.getByRole('button', { name: 'Dictate message' }).click();
    assert.equal(await page.getByLabel('Message Genie').inputValue(), 'mujhe dosa chahiye');
    assert.equal(await page.locator('.bubble').count(), 0);
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByRole('button', { name: 'Read reply aloud' }).click();
    assert.match(await page.evaluate(() => window.spoken), /Kaunsa option/);
  } finally { await browser.close(); }
});

test('three Royal Co rice cards preserve catalog entries and checkout menu context', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(12000);
    const send = async message => {
      await page.getByLabel('Message Genie').fill(message);
      await page.getByLabel('Send message').click();
    };
    await page.goto(origin, { waitUntil: 'networkidle' });
    await send('Show menu R019');
    const cards = page.locator('.dish').filter({ has: page.getByText(/^\d+\. Schezwan Fried Rice$/) });
    await cards.first().waitFor();
    assert.equal(await cards.count(), 3);
    const rows = await cards.allInnerTexts();
    for (const [minutes, price] of [[41, 286], [46, 286], [56, 228]]) {
      assert.ok(rows.some(row => row.includes(minutes + ' min') && row.includes('\u20b9' + price)));
    }
    assert.doesNotMatch(rows.join(' '), /Spice|stars|Option/);
    const choice = cards.filter({ hasText: '46 min' });
    await choice.getByRole('button').click();
    await page.locator('.answer').filter({ hasText: /46 minutes/ }).waitFor();
    await send('checkout');
    await page.locator('.review').filter({ hasText: 'Royal Co 19' }).waitFor();
    await send('okay show the menu for this restro');
    await page.getByText(/Checkout paused/).waitFor();
    assert.equal(await cards.count(), 6);
    assert.equal(await page.locator('.review').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    await browser.close();
  }
});
