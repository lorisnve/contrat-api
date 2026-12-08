import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ApiError } from './errors.js';

export const sessionBody = z.strictObject({ fsqToken: z.string().min(1).max(8192) });
export function originsFromConfig(value: string): Set<string> {
  const origins = value.split(',').map(origin => origin.trim());
  if (!origins.length || origins.some(origin => {
    try { const url = new URL(origin); return !['http:', 'https:'].includes(url.protocol) || url.origin !== origin; }
    catch { return true; }
  })) throw new Error('CORS_ORIGIN doit être une liste explicite d’origines HTTP(S), sans chemin ni wildcard');
  return new Set(origins);
}
export function validateTokens(value: unknown, production = false): Record<string, string> {
  const result = z.record(z.string().min(production ? 32 : 1).max(8192), z.string().min(1).max(128)).safeParse(value);
  if (!result.success || !Object.keys(result.data).length) throw new Error('Configuration des identités invalide');
  return result.data;
}
export interface Session { playerId: string; expiresAt: number }
const ttl = 2 * 60 * 60 * 1000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export class Sessions {
  private readonly items = new Map<string, Session>();
  constructor(private readonly clock = Date.now) {}
  private clean(): void {
    const now = this.clock();
    for (const [key, session] of this.items) if (session.expiresAt <= now) this.items.delete(key);
  }
  create(playerId: string, previous: string | undefined) {
    this.clean();
    if (previous) this.remove(previous);
    if (this.items.size >= 10_000) throw new ApiError(429, 'RATE_LIMITED', 'Trop de sessions actives');
    const token = randomBytes(32).toString('hex');
    const session = { playerId, expiresAt: this.clock() + ttl };
    this.items.set(hash(token), session);
    return { token, ...session };
  }
  get(token: string | undefined): Session | undefined {
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return undefined;
    const session = this.items.get(hash(token));
    if (session && session.expiresAt > this.clock()) return session;
    this.items.delete(hash(token));
    return undefined;
  }
  remove(token: string): void { this.items.delete(hash(token)); }
}
export function cookieToken(header: string | undefined, name: string): string | undefined {
  const values = (header ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(name + '='));
  return values.length === 1 ? values[0]!.slice(name.length + 1) : undefined;
}
