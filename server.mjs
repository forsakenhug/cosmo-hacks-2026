
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { headers, reply, roomApi } from './room-engine.mjs';

export { parseScript } from './room-engine.mjs';

const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/cue-relay.svg', ['cue-relay.svg', 'image/svg+xml']],
]);

export function makeServer({ now = Date.now } = {}) {
  const rooms = new Map();
  const api = roomApi({
    list: () => rooms, get: id => rooms.get(id),
    put: (id, value) => rooms.set(id, value), delete: id => rooms.delete(id),
  }, now);
  const timer = setInterval(api.cleanup, 60_000).unref();
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const asset = publicFiles.get(url.pathname);
      const response = req.method === 'GET' && asset
        ? new Response(readFileSync(new URL('./public/' + asset[0], import.meta.url)), {
          headers: { ...headers, 'content-type': asset[1] },
        })
        : url.pathname.startsWith('/api/')
          ? await api.fetch(new Request(url, {
            method: req.method, headers: req.headers,
            ...(!['GET', 'HEAD'].includes(req.method) ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
          }))
          : reply(404, { error: 'Page not found.' });
      if (!res.destroyed) {
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      }
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500, { ...headers, 'content-type': 'application/json' });
      if (!res.destroyed) res.end('{"error":"Something went wrong on the server."}');
    }
  });
  server.on('close', () => clearInterval(timer));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST || '127.0.0.1', port = Number(process.env.PORT || 4173);
  makeServer().listen(port, host, () => console.log('Cue Relay at http://' + host + ':' + port));
}
