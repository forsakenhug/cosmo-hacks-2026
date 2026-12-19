
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const TTL = 24 * 60 * 60 * 1000;
const MAX_ROOMS = 100;
const token = () => randomBytes(24).toString('base64url');
const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
]);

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
  if (!(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
    throw new RequestError(415, 'Send the data as JSON.');
  }
  let size = 0, parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > 65_536) throw new RequestError(413, 'The request is too large.');
    parts.push(part);
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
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
  const index = player.queue[0];
  const turn = room.turns[index], previous = room.turns[index - 1];
  return {
    type: 'player', title: room.title, role: player.role.name, total: player.total,
    learned: player.learned, attempts: player.attempts, firstTry: player.firstTry,
    card: turn ? {
      id: turn.id, cue: previous ? { name: previous.name, text: previous.text } : null,
      ...(player.revealed ? { answer: turn.text } : {}),
    } : null,
  };
}

export function makeServer({ now = Date.now } = {}) {
  const rooms = new Map();
  const cleanup = () => {
    for (const [id, room] of rooms) if (room.expires <= now()) rooms.delete(id);
  };
  const timer = setInterval(cleanup, 60_000).unref();
  const server = createServer(async (req, res) => {
    const send = (status, value, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, {
        'content-type': type, 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      });
      res.end(Buffer.isBuffer(value) ? value : JSON.stringify(value));
    };
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      const asset = publicFiles.get(path);
      if (req.method === 'GET' && asset) {
        return send(200, readFileSync(new URL('./public/' + asset[0], import.meta.url)), asset[1]);
      }
      if (!path.startsWith('/api/')) throw new RequestError(404, 'Page not found.');
      cleanup();
      if (req.method === 'POST' && path === '/api/rooms') {
        if (rooms.size >= MAX_ROOMS) throw new RequestError(503, 'The rehearsal room limit has been reached.');
        const body = await jsonBody(req);
        if (rooms.size >= MAX_ROOMS) throw new RequestError(503, 'The rehearsal room limit has been reached.');
        const title = tidy(body.title, 72, 'Enter a title of up to 72 characters.');
        const script = parseScript(body.script);
        const id = token(), invite = token(), leader = token();
        rooms.set(id, { ...script, title, invite, leader, expires: now() + TTL, players: new Map() });
        return send(201, { id, invite, session: leader });
      }
      const match = path.match(/^\/api\/rooms\/([A-Za-z0-9_-]{32})\/(options|join|state|reveal|mark|close)$/);
      const room = match && rooms.get(match[1]);
      if (!room) throw new RequestError(404, 'This room was not found, has closed, or has expired.');
      const action = match[2], method = req.method, session = req.headers.authorization;
      if (method === 'POST' && (action === 'options' || action === 'join')) {
        const body = await jsonBody(req);
        if (body.invite !== room.invite) throw new RequestError(404, 'This invitation is invalid.');
        if (rooms.get(match[1]) !== room || room.expires <= now()) throw new RequestError(404, 'This room has expired.');
        if (action === 'options') return send(200, { title: room.title, roles: roleList(room) });
        const role = room.roles.find(entry => entry.id === body.role);
        if (!role) throw new RequestError(400, 'Choose a role.');
        if (room.players.has(role.id)) throw new RequestError(409, 'This role has already been claimed. Choose another one.');
        const queue = room.turns.filter(turn => turn.role === role.id).map(turn => turn.id);
        const player = { token: token(), role, total: queue.length, queue, revealed: false,
          attempts: 0, learned: 0, firstTry: 0, touched: new Set() };
        room.players.set(role.id, player);
        return send(201, { session: player.token });
      }
      const leader = session === 'Bearer ' + room.leader;
      const player = [...room.players.values()].find(entry => session === 'Bearer ' + entry.token);
      if (!leader && !player) throw new RequestError(403, 'You do not have access to this room.');
      if (method === 'GET' && action === 'state') {
        return send(200, leader ? {
          type: 'leader', title: room.title, invite: room.invite, expires: room.expires,
          roles: roleList(room).map(role => {
            const p = room.players.get(role.id);
            return { ...role, learned: p?.learned ?? 0, attempts: p?.attempts ?? 0, firstTry: p?.firstTry ?? 0 };
          }),
        } : playerView(room, player));
      }
      if (method === 'POST' && action === 'close' && leader) {
        rooms.delete(match[1]);
        return send(200, { closed: true });
      }
      if (method === 'POST' && player && (action === 'reveal' || action === 'mark')) {
        const data = await jsonBody(req);
        if (rooms.get(match[1]) !== room || room.expires <= now()) throw new RequestError(404, 'This room has expired.');
        if (!Number.isInteger(data.id) || data.id !== player.queue[0]) {
          throw new RequestError(409, 'The current line has changed. Refresh to continue.');
        }
        if (action === 'reveal') {
          player.revealed = true;
        } else {
          if (!player.revealed || !['remembered', 'retry'].includes(data.result)) {
            throw new RequestError(409, 'Reveal the line before rating your recall.');
          }
          const current = player.queue.shift();
          player.attempts++;
          if (data.result === 'retry') player.queue.push(current);
          else {
            player.learned++;
            if (!player.touched.has(current)) player.firstTry++;
          }
          player.touched.add(current);
          player.revealed = false;
        }
        return send(200, playerView(room, player));
      }
      throw new RequestError(403, 'This action is unavailable for your role.');
    } catch (error) {
      if (res.destroyed) return;
      if (!(error instanceof RequestError)) console.error(error);
      return send(error.status || 500, { error: error.status ? error.message : 'Something went wrong on the server.' });
    }
  });
  server.on('close', () => clearInterval(timer));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST || '127.0.0.1', port = Number(process.env.PORT || 4173);
  makeServer().listen(port, host, () => console.log('Cue Relay at http://' + host + ':' + port));
}
