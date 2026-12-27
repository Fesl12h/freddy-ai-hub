import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';
import { logEvent } from '../db';
import { tick } from './tick';

/**
 * Der Taktgeber. Es gibt genau eine Instanz, daher läuft nie dieselbe Aufgabe doppelt.
 * Ein Alarm bearbeitet genau eine Aufgabe und stellt dann den nächsten Alarm. So bleibt jeder Lauf
 * unter den Grenzen des Gratis-Tarifs (15 Minuten Laufzeit, 50 externe Anfragen je Aufruf).
 */
export class Conductor extends DurableObject<Env> {
  private busy = false;
  async kick(): Promise<void> {
    if (this.busy) { await this.ctx.storage.put('again', true); return; }
    const at = await this.ctx.storage.getAlarm();
    if (at === null || at > Date.now() + 500) await this.ctx.storage.setAlarm(Date.now() + 50);
  }
  async alarm(): Promise<void> {
    this.busy = true;
    let next: number | null = 30_000;
    try { next = await tick(this.env); }
    catch (e) { await logEvent(this.env, 'error', `Taktgeber: ${String((e as Error)?.message ?? e)}`).catch(() => {}); }
    finally { this.busy = false; }
    if (await this.ctx.storage.get('again')) { await this.ctx.storage.delete('again'); next = 50; }
    if (next !== null) await this.ctx.storage.setAlarm(Date.now() + Math.max(50, next));
  }
}
export const kick = (env: Env) => env.CONDUCTOR.get(env.CONDUCTOR.idFromName('main')).kick();
