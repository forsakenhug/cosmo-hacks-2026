
import { DurableObject } from 'cloudflare:workers';
import { headers, roomApi } from './room-engine.mjs';

export class RehearsalRooms extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const storage = ctx.storage;
    this.api = roomApi({
      list: () => storage.list(),
      get: id => storage.get(id),
      async put(id, room) {
        if ((await storage.getAlarm()) === null) {
          await storage.setAlarm(Date.now() + 60 * 60 * 1000);
        }
        await storage.put(id, room);
      },
      delete: id => storage.delete(id),
    });
  }

  fetch(request) { return this.api.fetch(request); }

  async alarm() {
    // Schedule the next sweep before pruning; empty stores never need another sweep.
    const count = await this.api.cleanup();
    if (count > 0) await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000);
  }
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) return env.ROOMS.getByName('cue-relay-preview-v1').fetch(request);
    const response = await env.ASSETS.fetch(request);
    const secured = new Response(response.body, response);
    for (const [key, value] of Object.entries(headers)) secured.headers.set(key, value);
    return secured;
  },
};
