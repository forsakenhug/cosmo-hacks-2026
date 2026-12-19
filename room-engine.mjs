
const TTL = 24 * 60 * 60 * 1000;
const MAX_ROOMS = 100;
const MAX_REQUEST = 65_536;
const roomPath = /^\/api\/rooms\/([A-Za-z0-9_-]{32})\/(options|join|state|reveal|mark|close)$/;
const token = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))))
  .replaceAll('+', '-').replaceAll('/', '_');

export const headers = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

export const reply = (status, value) => Response.json(value, { status, headers });

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function tidy(value, max, label) {
  const result = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!result || result.length > max || /[\r\n\u0000-\u001f\u007f]/.test(result)) {
    throw new RequestError(400, label);
  }
  return result;
}

export function parseScript(input) {
  if (typeof input !== 'string' || input.length > 12_000) {
    throw new RequestError(400, 'Use a script of up to 12,000 characters.');
  }
  const turns = [], roles = new Map();
  for (const [n, line] of input.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const match = line.match(/^([^:]{1,36}):\s*(.+)$/u);
    if (!match) throw new RequestError(400, 'Line ' + (n + 1) + ': use Speaker: line.');
    const name = tidy(match[1], 32, 'A role name can have up to 32 characters.');
    const text = tidy(match[2], 1000, 'Each line must have 1 to 1,000 characters.');
    const key = name.toLowerCase();
    if (!roles.has(key)) roles.set(key, { id: String(roles.size + 1), name });
    const role = roles.get(key);
    turns.push({ id: turns.length, role: role.id, name: role.name, text });
  }
  if (turns.length < 2 || turns.length > 60 || roles.size < 2 || roles.size > 8) {
    throw new RequestError(400, 'Use 2–8 roles and 2–60 lines.');
  }
  return { turns, roles: [...roles.values()] };
}

async function jsonBody(req) {
  const type = (req.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') throw new RequestError(415, 'Send the data as JSON.');
  if (Number(req.headers.get('content-length')) > MAX_REQUEST) {
    throw new RequestError(413, 'The request is too large.');
  }
  const reader = req.body?.getReader();
  if (!reader) throw new RequestError(400, 'Invalid request data.');
  let size = 0, raw = '';
  const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REQUEST) {
      void reader.cancel().catch(() => {});
      throw new RequestError(413, 'The request is too large.');
    }
    raw += decoder.decode(value, { stream: true });
  }
  try {
    const value = JSON.parse(raw + decoder.decode());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new RequestError(400, 'Invalid request data.'); }
}

function roleList(room) {
  return room.roles.map(({ id, name }) => ({
    id, name, total: room.turns.filter(turn => turn.role === id).length,
    taken: room.players.has(id),
  }));
}

function playerView(room, player) {
  const index = player.queue[0], turn = room.turns[index], previous = room.turns[index - 1];
  return {
    type: 'player', title: room.title, role: player.role.name, total: player.total,
    learned: player.learned, attempts: player.attempts, firstTry: player.firstTry,
    card: turn ? {
      id: turn.id, cue: previous ? { name: previous.name, text: previous.text } : null,
      ...(player.revealed ? { answer: turn.text } : {}),
    } : null,
  };
}

export function roomApi(store, now = Date.now) {
  let pending = Promise.resolve();
  function serial(work) {
    const job = pending.then(work);
    pending = job.catch(() => {});
    return job;
  }
  async function prune() {
    let active = 0;
    for (const [key, room] of await store.list()) {
      if (room.expires <= now()) await store.delete(key);
      else active++;
    }
    return active;
  }
  function readRoom(id) {
    return store.get(id);
  }
  async function handle(req, path, body) {
    const method = req.method;
    if (method === 'POST' && path === '/api/rooms') {
      const title = tidy(body.title, 72, 'Enter a title of up to 72 characters.');
      const script = parseScript(body.script);
      if (await prune() >= MAX_ROOMS) throw new RequestError(503, 'The rehearsal room limit has been reached.');
      const id = token(), invite = token(), leader = token();
      await store.put(id, { ...script, title, invite, leader, expires: now() + TTL, players: new Map() });
      return reply(201, { id, invite, session: leader });
    }
    const match = path.match(roomPath);
    const room = match && await readRoom(match[1]);
    if (!room || room.expires <= now()) throw new RequestError(404, 'This room was not found, has closed, or has expired.');
    const [, id, action] = match, session = req.headers.get('authorization');
    if (method === 'POST' && (action === 'options' || action === 'join')) {
      if (body.invite !== room.invite) throw new RequestError(404, 'This invitation is invalid.');
      if (action === 'options') return reply(200, { title: room.title, roles: roleList(room) });
      const role = room.roles.find(entry => entry.id === body.role);
      if (!role) throw new RequestError(400, 'Choose a role.');
      if (room.players.has(role.id)) throw new RequestError(409, 'This role has already been claimed. Choose another one.');
      const queue = room.turns.filter(turn => turn.role === role.id).map(turn => turn.id);
      const player = { token: token(), role, total: queue.length, queue, revealed: false,
        attempts: 0, learned: 0, firstTry: 0, touched: new Set() };
      room.players.set(role.id, player);
      await store.put(id, room);
      return reply(201, { session: player.token });
    }
    const leader = session === 'Bearer ' + room.leader;
    const player = [...room.players.values()].find(entry => session === 'Bearer ' + entry.token);
    if (!leader && !player) throw new RequestError(403, 'You do not have access to this room.');
    if (method === 'GET' && action === 'state') {
      return reply(200, leader ? {
        type: 'leader', title: room.title, invite: room.invite, expires: room.expires,
        roles: roleList(room).map(role => {
          const p = room.players.get(role.id);
          return { ...role, learned: p?.learned ?? 0, attempts: p?.attempts ?? 0, firstTry: p?.firstTry ?? 0 };
        }),
      } : playerView(room, player));
    }
    if (method === 'POST' && action === 'close' && leader) {
      await store.delete(id);
      return reply(200, { closed: true });
    }
    if (method === 'POST' && player && (action === 'reveal' || action === 'mark')) {
      if (!Number.isInteger(body.id) || body.id !== player.queue[0]) {
        throw new RequestError(409, 'The current line has changed. Refresh to continue.');
      }
      if (action === 'reveal') {
        player.revealed = true;
      } else {
        if (!player.revealed || !['remembered', 'retry'].includes(body.result)) {
          throw new RequestError(409, 'Reveal the line before rating your recall.');
        }
        const current = player.queue.shift();
        player.attempts++;
        if (body.result === 'retry') player.queue.push(current);
        else {
          player.learned++;
          if (!player.touched.has(current)) player.firstTry++;
        }
        player.touched.add(current);
        player.revealed = false;
      }
      await store.put(id, room);
      return reply(200, playerView(room, player));
    }
    throw new RequestError(403, 'This action is unavailable for your role.');
  }
  return {
    cleanup: () => serial(prune),
    async fetch(req) {
      try {
        const path = new URL(req.url).pathname;
        if (path !== '/api/rooms' && !roomPath.test(path)) throw new RequestError(404, 'Page not found.');
        // Read bodies before entering the room queue so a slow client cannot hold that queue.
        const body = req.method === 'POST' ? await jsonBody(req) : {};
        return await serial(() => handle(req, path, body));
      } catch (error) {
        if (!(error instanceof RequestError)) console.error(error);
        return reply(error.status || 500, { error: error.status ? error.message : 'Something went wrong on the server.' });
      }
    },
  };
}
