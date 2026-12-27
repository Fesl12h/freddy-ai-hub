import type { Context, Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Env } from './env';
import { now } from './db';

const COOKIE = '__Host-freddy', DEV_COOKIE = 'freddy', DAYS = 30;
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function mac(secret: string, msg: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
function same(a: string, b: string) { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; }

export const passwordReady = (env: Env) => (env.APP_PASSWORD?.length ?? 0) >= 12;
const cookieName = (c: Context) => (new URL(c.req.url).protocol === 'https:' ? COOKIE : DEV_COOKIE);

/** Das Passwort selbst ist der Signaturschlüssel: Wer es ändert, meldet damit alle Geräte ab. */
export async function startSession(c: Context<{ Bindings: Env }>) {
  const exp = now() + DAYS * 86_400_000, body = `${exp}.${crypto.randomUUID()}`;
  setCookie(c, cookieName(c), `${body}.${await mac(c.env.APP_PASSWORD!, `session:${body}`)}`, { httpOnly: true, sameSite: 'Strict', secure: cookieName(c) === COOKIE, path: '/', maxAge: DAYS * 86_400 });
}
export const endSession = (c: Context) => deleteCookie(c, cookieName(c), { path: '/', secure: cookieName(c) === COOKIE });
export async function hasSession(c: Context<{ Bindings: Env }>) {
  if (!passwordReady(c.env)) return false;
  const [exp, id, sig] = (getCookie(c, cookieName(c)) ?? '').split('.');
  return !!sig && Number(exp) > now() && same(sig, await mac(c.env.APP_PASSWORD!, `session:${exp}.${id}`));
}
export async function checkPassword(env: Env, given: string) { return same(await mac('compare', given), await mac('compare', env.APP_PASSWORD!)); }

export async function requireSession(c: Context<{ Bindings: Env }>, next: Next) {
  if (!(await hasSession(c))) return c.json({ error: 'Bitte anmelden.' }, 401);
  await next();
}
/** Schreibende Anfragen nur aus der eigenen Oberfläche: eigener Header plus Herkunftsprüfung. */
export async function sameOrigin(c: Context, next: Next) {
  if (c.req.method !== 'GET') {
    const origin = c.req.header('origin');
    if (c.req.header('x-freddy') !== '1' || (origin && origin !== new URL(c.req.url).origin)) return c.json({ error: 'Anfrage abgelehnt.' }, 403);
  }
  await next();
}
export async function limited(env: Env, key: string, max: number, windowMs: number): Promise<boolean> {
  const since = now() - windowMs;
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM rate_events WHERE key = ? AND created_at > ?').bind(key, since).first<{ n: number }>();
  if ((row?.n ?? 0) >= max) return true;
  await env.DB.prepare('INSERT INTO rate_events VALUES (?, ?)').bind(key, now()).run();
  return false;
}
export async function ipKey(c: Context<{ Bindings: Env }>) { return (await mac(c.env.APP_PASSWORD ?? 'x', c.req.header('cf-connecting-ip') ?? 'lokal')).slice(0, 24); }
