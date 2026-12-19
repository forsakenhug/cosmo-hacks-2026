
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const playwright = process.env.PLAYWRIGHT_MODULE ? pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href : 'playwright';
const { chromium } = await import(playwright);
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { makeServer } from '../server.mjs';
mkdirSync('.qa', { recursive: true });
const external = process.env.CUE_RELAY_TEST_URL;
const server = external ? null : makeServer().listen(0, '127.0.0.1');
if (server) await once(server, 'listening');
const base = external ? new URL(external).origin : 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
async function checkBrand(page) {
  const brand = page.getByRole('link', { name: 'Cue Relay home' });
  const mark = brand.locator('img[alt=""]');
  await mark.evaluate(image => image.decode());
  assert.equal(await mark.getAttribute('src'), '/handoff.svg');
  assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'), '/handoff.svg');
  assert.equal(await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor), 'rgb(246, 247, 248)');
}
try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const phone = await browser.newContext({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
  const leader = await desktop.newPage(), student = await phone.newPage();
  const errors = [];
  for (const page of [leader, student]) {
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  }
  await leader.goto(base);
  await leader.getByRole('button', { name: 'Create room' }).waitFor();
  await leader.getByRole('link', { name: 'Cue Relay home' }).waitFor();
  assert.deepEqual(await leader.locator('.brand span').allTextContents(), ['Cue', 'Relay']);
  assert.equal(await leader.locator('body').evaluate(body => getComputedStyle(body).backgroundImage), 'none');
  await checkBrand(leader);
  assert.equal(await leader.locator('html').getAttribute('lang'), 'en');
  await leader.screenshot({ path: '.qa/home-desktop-en.png', fullPage: true });
  for (const width of [320, 390, 768]) {
    const responsive = await browser.newPage({ viewport: { width, height: 860 }, reducedMotion: 'reduce' });
    await responsive.goto(base);
    await responsive.getByRole('button', { name: 'Create room' }).waitFor();
    assert.equal(await responsive.evaluate(() => document.documentElement.scrollWidth), width);
    await checkBrand(responsive);
    const duration = await responsive.getByRole('button', { name: 'Create room' })
      .evaluate(button => getComputedStyle(button).transitionDuration);
    assert.equal(duration, '0s');
    if (width === 390) await responsive.screenshot({ path: '.qa/home-phone-en.png', fullPage: true });
    await responsive.close();
  }
  await leader.getByRole('button', { name: 'Try an example' }).click();
  await leader.getByRole('button', { name: 'Create room' }).click();
  const link = await leader.getByLabel('Invite link').inputValue();
  await student.goto(link);
  await student.getByRole('radio', { name: /Ravi/ }).check();
  await student.getByRole('button', { name: 'Join rehearsal' }).click();
  await student.getByText('Cue · Maya').waitFor();
  assert.equal(await student.getByText(/First, we measured/).count(), 0, 'answer hidden before reveal');
  assert.equal(await student.evaluate(() => document.documentElement.scrollWidth), 360);
  await student.getByRole('button', { name: 'Reveal my line' }).click();
  await student.getByText(/First, we measured/).waitFor();
  await student.screenshot({ path: '.qa/rehearsal-phone-en.png', fullPage: true });
  assert.equal(await student.evaluate(() => document.activeElement.id), 'answer');
  await student.getByRole('button', { name: 'Try again later' }).click();
  await student.getByText(/We found that small leaks/).waitFor();
  await student.reload();
  await student.getByText(/We found that small leaks/).waitFor();
  await student.getByRole('button', { name: 'Reveal my line' }).click();
  await student.getByRole('button', { name: 'I remembered' }).click();
  await student.getByText(/Today we’re showing/).waitFor();
  await student.getByRole('button', { name: 'Reveal my line' }).click();
  await student.getByRole('button', { name: 'I remembered' }).click();
  await student.getByRole('heading', { name: /Nice work, Ravi/ }).waitFor();
  await leader.getByText('2/2 lines mastered').waitFor();
  await leader.getByText('1 on the first try · 3 attempts').waitFor();
  await leader.screenshot({ path: '.qa/leader.png', fullPage: true });
  await student.screenshot({ path: '.qa/student.png', fullPage: true });
  await leader.setViewportSize({ width: 320, height: 660 });
  const closeButton = leader.getByRole('button', { name: 'Close room', exact: true });
  await closeButton.focus();
  await leader.keyboard.press('Enter');
  const dialog = leader.getByRole('dialog', { name: 'Close this rehearsal?' });
  await dialog.waitFor();
  const bounds = await dialog.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320);
  assert.equal(await leader.evaluate(() => document.activeElement.textContent), 'Keep room open');
  await leader.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await leader.evaluate(() => document.activeElement.textContent), 'Close room');
  await student.reload();
  await student.getByRole('heading', { name: /Nice work, Ravi/ }).waitFor();
  await leader.keyboard.press('Enter');
  await dialog.waitFor();
  await leader.keyboard.press('Tab');
  assert.equal(await leader.evaluate(() => document.activeElement.textContent), 'Delete room');
  await leader.keyboard.press('Enter');
  await leader.getByRole('button', { name: 'Create room' }).waitFor();
  await leader.getByRole('link', { name: 'Cue Relay home' }).waitFor();
  assert.deepEqual(await leader.locator('.brand span').allTextContents(), ['Cue', 'Relay']);
  assert.equal(await leader.locator('body').evaluate(body => getComputedStyle(body).backgroundImage), 'none');
  await checkBrand(leader);
  await student.reload();
  await student.getByRole('heading', { name: 'Couldn’t join.' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Edge smoke: leader + isolated 360px guest, hidden/revealed answer, keyboard focus, retry, reload, live progress, closure.');
} finally {
  await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
