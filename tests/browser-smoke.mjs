
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const playwright = process.env.PLAYWRIGHT_MODULE ? pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href : 'playwright';
const { chromium } = await import(playwright);
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { makeServer } from '../server.mjs';
mkdirSync('.qa', { recursive: true });
const server = makeServer().listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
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
  await leader.getByRole('button', { name: 'Usar roteiro de exemplo' }).click();
  await leader.getByRole('button', { name: 'Criar sala' }).click();
  const link = await leader.getByLabel('Link para o grupo').inputValue();
  await student.goto(link);
  await student.getByRole('radio', { name: /Ravi/ }).check();
  await student.getByRole('button', { name: 'Entrar e ensaiar' }).click();
  await student.getByText('Deixa · Lia').waitFor();
  assert.equal(await student.getByText(/Primeiro, medimos/).count(), 0, 'answer hidden before reveal');
  assert.equal(await student.evaluate(() => document.documentElement.scrollWidth), 360);
  await student.getByRole('button', { name: 'Revelar minha fala' }).click();
  await student.getByText(/Primeiro, medimos/).waitFor();
  assert.equal(await student.evaluate(() => document.activeElement.id), 'answer');
  await student.getByRole('button', { name: 'Repetir depois' }).click();
  await student.getByText(/Descobrimos que pequenos/).waitFor();
  await student.reload();
  await student.getByText(/Descobrimos que pequenos/).waitFor();
  await student.getByRole('button', { name: 'Revelar minha fala' }).click();
  await student.getByRole('button', { name: 'Lembrei' }).click();
  await student.getByText(/Hoje vamos mostrar/).waitFor();
  await student.getByRole('button', { name: 'Revelar minha fala' }).click();
  await student.getByRole('button', { name: 'Lembrei' }).click();
  await student.getByRole('heading', { name: /Boa, Ravi/ }).waitFor();
  await leader.getByText('2/2 falas dominadas').waitFor();
  await leader.getByText('1 de primeira · 3 tentativas').waitFor();
  await leader.screenshot({ path: '.qa/leader.png', fullPage: true });
  await student.screenshot({ path: '.qa/student.png', fullPage: true });
  leader.once('dialog', d => d.accept());
  await leader.getByRole('button', { name: 'Encerrar sala' }).click();
  await leader.getByRole('button', { name: 'Criar sala' }).waitFor();
  await student.reload();
  await student.getByRole('heading', { name: 'Não deu pra entrar.' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Edge smoke: leader + isolated 360px guest, hidden/revealed answer, keyboard focus, retry, reload, live progress, closure.');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
