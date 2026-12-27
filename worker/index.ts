import { Hono } from 'hono';
import type { Env } from './env';
import { api } from './api';
import { ensureSchema, now } from './db';
import { kick } from './engine/conductor';
import { servePreview } from './preview';

export { Conductor } from './engine/conductor';

const app = new Hono<{ Bindings: Env }>();
app.route('/api', api);
app.get('/p/*', async (c) => { await ensureSchema(c.env); return servePreview(c.env, new URL(c.req.url)); });
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(_e, env) {
    await ensureSchema(env);
    await kick(env);
    // Aufräumen, damit die Datenbank im Gratis-Tarif klein bleibt.
    const old = (days: number) => now() - days * 86_400_000;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM rate_events WHERE created_at < ?').bind(old(1)), env.DB.prepare('DELETE FROM llm_cache WHERE created_at < ?').bind(old(2)),
      env.DB.prepare('DELETE FROM events WHERE created_at < ?').bind(old(45)), env.DB.prepare('DELETE FROM runs WHERE created_at < ?').bind(old(45)),
      env.DB.prepare('DELETE FROM file_history WHERE created_at < ?').bind(old(60)),
    ]);
  },
} satisfies ExportedHandler<Env>;
