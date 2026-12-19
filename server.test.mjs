
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { makeServer, parseScript } from './server.mjs';

const script = 'Maya: Opening.\nRavi: My first line.\nMaya: Another cue.\nRavi: Second line.';
async function setup(t, options) {
  const server = makeServer(options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())));
  const url = 'http://127.0.0.1:' + server.address().port;
  const request = async (path, body, session) => {
    const r = await fetch(url + '/api/rooms' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(session ? { Authorization: 'Bearer ' + session } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, data: await r.json() };
  };
  const create = async title => (await request('', { title, script })).data;
  return { request, create, url };
}

test('scripts keep punctuation, turn order, and case-insensitive roles together', () => {
  const data = parseScript('Maya: Good morning: let’s begin.\r\nRavi: Ready.\nmaya: Here we go.');
  assert.equal(data.roles.length, 2);
  assert.deepEqual(data.turns.map(x => x.role), ['1', '2', '1']);
  assert.equal(data.turns[0].text, 'Good morning: let’s begin.');
  assert.throws(() => parseScript('Maya: Good morning\nMissing speaker'), /Line 2/);
});

test('two clients share progress; reveal and retry preserve first-try counts', async t => {
  const { request, create } = await setup(t);
  const room = await create('Science fair');
  const p = '/' + room.id;
  const guest = (await request(p + '/join', { invite: room.invite, role: '2' })).data.session;
  const before = (await request(p + '/state', undefined, guest)).data;
  assert.equal(before.card.cue.text, 'Opening.');
  assert.equal(Object.hasOwn(before.card, 'answer'), false);
  assert.equal((await request(p + '/mark', { id: 1, result: 'remembered' }, guest)).status, 409);
  const revealed = await request(p + '/reveal', { id: 1 }, guest);
  assert.equal(revealed.data.card.answer, 'My first line.');
  const retry = await request(p + '/mark', { id: 1, result: 'retry' }, guest);
  assert.equal(retry.data.card.id, 3);
  assert.equal((await request(p + '/mark', { id: 1, result: 'retry' }, guest)).status, 409);
  for (const id of [3, 1]) {
    await request(p + '/reveal', { id }, guest);
    const marked = await request(p + '/mark', { id, result: 'remembered' }, guest);
    assert.equal(marked.status, 200);
  }
  assert.equal((await request(p + '/state', undefined, guest)).data.card, null);
  const leader = (await request(p + '/state', undefined, room.session)).data;
  assert.deepEqual(leader.roles[1], { id: '2', name: 'Ravi', total: 2, taken: true, learned: 2, attempts: 3, firstTry: 1 });
});

test('an invite does not grant leader access and room sessions cannot cross', async t => {
  const { request, create } = await setup(t);
  const a = await create('A'), b = await create('B');
  const guest = (await request('/' + a.id + '/join', { invite: a.invite, role: '2' })).data.session;
  assert.equal((await request('/' + b.id + '/state', undefined, guest)).status, 403);
  assert.equal((await request('/' + a.id + '/state', undefined, a.invite)).status, 403);
  assert.equal((await request('/' + a.id + '/close', {}, guest)).status, 403);
  assert.equal((await request('/' + b.id + '/options', { invite: a.invite })).status, 404);
  const options = (await request('/' + a.id + '/options', { invite: a.invite })).data;
  assert.equal(JSON.stringify(options).includes('Opening.'), false);
  assert.equal(JSON.stringify(options).includes(a.session), false);
});

test('a role has one seat, including simultaneous attempts', async t => {
  const { request, create } = await setup(t);
  const room = await create('Concurrent claims');
  const join = () => request('/' + room.id + '/join', { invite: room.invite, role: '1' });
  const replies = await Promise.all([join(), join()]);
  assert.deepEqual(replies.map(x => x.status).sort(), [201, 409]);
});

test('closing a room revokes the invite and progress', async t => {
  const { request, create } = await setup(t);
  const room = await create('Disposable room');
  const p = '/' + room.id;
  assert.equal((await request(p + '/close', {}, room.session)).status, 200);
  assert.equal((await request(p + '/options', { invite: room.invite })).status, 404);
  assert.equal((await request(p + '/state', undefined, room.session)).status, 404);
});

test('expiry invalidates the invite at 24 hours', async t => {
  let time = 0;
  const { request, create } = await setup(t, { now: () => time });
  const room = await create('Timer');
  const p = '/' + room.id + '/options';
  time = 86_399_999;
  assert.equal((await request(p, { invite: room.invite })).status, 200);
  time++;
  assert.equal((await request(p, { invite: room.invite })).status, 404);
});

test('home and scripts are delivered without remote dependencies', async t => {
  const { url } = await setup(t);
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await response.text(), /Cue Relay/);
  assert.equal((await fetch(url + '/app.js')).status, 200);
  assert.equal((await fetch(url + '/package.json')).status, 404);
});
