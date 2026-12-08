import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ApiError } from './errors.js';

export type State = Record<string, unknown>;
export interface Level { levelId: string; conditions: State }
// Implemented by the actual game, never by trusting a score from the browser.
export interface GameEngine {
  levels: readonly Level[];
  validateState(game: Readonly<Game>, state: State): boolean;
  finalScore(game: Readonly<Game>, state: State): number;
}
export interface Challenge extends Level { date: string; seed: string }
export interface Game {
  id: string;
  playerId: string;
  kind: 'free' | 'daily';
  mode: 'normal' | 'assisted';
  status: 'in_progress' | 'paused' | 'finished';
  levelId: string;
  seed: string;
  conditions: State;
  challengeDate: string | null;
  createdAt: string;
  durationMs: number | null;
  score: number | null;
  state: State | null;
  expiresAt: string | null;
  finishedAt: string | null;
  hubDelivery: 'not_applicable' | 'pending' | 'sent';
}
interface RecordData extends Game { activeSince: number | null; elapsed: number; expired: boolean }
interface Row { data: string }
export interface HubIntegration {
  url: string;
  gameKey: string;
  tokenForPlayer(playerId: string): string | Promise<string>;
  // Adapter to the real, separately supplied hub v1 schema.
  payload(game: Readonly<Game>): State;
}
const dayMs = 86_400_000;
const parisDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});
export function dateInParis(now: number): string { return parisDate.format(new Date(now)); }
function read(row: unknown): RecordData | undefined {
  return row ? JSON.parse((row as Row).data) as RecordData : undefined;
}
function present(record: RecordData, now: number): Game {
  const { activeSince, elapsed, expired: _expired, ...game } = record;
  game.durationMs = game.mode === 'assisted' ? null
    : elapsed + (activeSince === null ? 0 : Math.max(0, now - activeSince));
  return structuredClone(game);
}

export class GameService {
  private readonly db: DatabaseSync;
  constructor(path: string, private readonly engine: GameEngine, private readonly clock = Date.now) {
    if (!engine.levels.length || new Set(engine.levels.map(l => l.levelId)).size !== engine.levels.length
      || engine.levels.some(l => !l.levelId)) throw new Error('Catalogue de niveaux invalide');
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY, player TEXT NOT NULL, kind TEXT NOT NULL, mode TEXT NOT NULL,
        status TEXT NOT NULL, challenge_date TEXT, created TEXT NOT NULL, data TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS daily_attempt ON games(player, challenge_date)
        WHERE kind = 'daily' AND mode = 'normal';
      CREATE INDEX IF NOT EXISTS my_games ON games(player, status, created DESC);
      CREATE TABLE IF NOT EXISTS challenges (date TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS hub_outbox (
        game_id TEXT PRIMARY KEY REFERENCES games(id), attempts INTEGER NOT NULL DEFAULT 0,
        next_try INTEGER NOT NULL DEFAULT 0, lease_until INTEGER NOT NULL DEFAULT 0
      );
      PRAGMA foreign_keys = ON;
    `);
  }
  close(): void { this.db.close(); }
  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = work(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  private save(game: RecordData): void {
    this.db.prepare(`INSERT INTO games VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status=excluded.status, data=excluded.data`).run(
      game.id, game.playerId, game.kind, game.mode, game.status, game.challengeDate,
      game.createdAt, JSON.stringify(game),
    );
  }
  private challenge(now: number): Challenge {
    const date = dateInParis(now);
    const row = this.db.prepare('SELECT data FROM challenges WHERE date=?').get(date) as Row | undefined;
    if (row) return JSON.parse(row.data) as Challenge;
    const hash = createHash('sha256').update(date).digest('hex');
    const levels = [...this.engine.levels].sort((a, b) => a.levelId.localeCompare(b.levelId));
    const level = levels[parseInt(hash.slice(0, 8), 16) % levels.length]!;
    const challenge = { ...structuredClone(level), date, seed: hash };
    this.db.prepare('INSERT INTO challenges VALUES (?, ?)').run(date, JSON.stringify(challenge));
    return challenge;
  }
  today(): Challenge { return this.transaction(() => this.challenge(this.clock())); }
  start(playerId: string, input: { kind: Game['kind']; mode: Game['mode']; levelId?: string | undefined }): Game {
    return this.transaction(() => {
      const now = this.clock();
      const daily = input.kind === 'daily' ? this.challenge(now) : undefined;
      const level = daily ?? this.engine.levels.find(l => l.levelId === input.levelId);
      if (!level) throw new ApiError(404, 'NOT_FOUND', 'Niveau inconnu');
      if (daily && input.mode === 'normal' && this.db.prepare(
        "SELECT id FROM games WHERE player=? AND challenge_date=? AND kind='daily' AND mode='normal'",
      ).get(playerId, daily.date)) throw new ApiError(409, 'DAILY_ATTEMPT_USED', 'Tentative classée déjà utilisée');
      const game: RecordData = {
        id: randomUUID(), playerId, kind: input.kind, mode: input.mode, status: 'in_progress',
        levelId: level.levelId, conditions: structuredClone(level.conditions), seed: daily?.seed ?? randomUUID(),
        challengeDate: daily?.date ?? null, createdAt: new Date(now).toISOString(),
        durationMs: input.mode === 'normal' ? 0 : null, score: null, state: null,
        expiresAt: null, finishedAt: null, hubDelivery: 'not_applicable',
        activeSince: now, elapsed: 0, expired: false,
      };
      this.save(game);
      return present(game, now);
    });
  }
  private owned(player: string, id: string): RecordData {
    const game = read(this.db.prepare('SELECT data FROM games WHERE id=? AND player=?').get(id, player));
    if (!game) throw new ApiError(404, 'NOT_FOUND', 'Partie introuvable');
    return game;
  }
  // Expiration is committed before the transition transaction, including on rejected requests.
  private expire(now: number): void {
    this.transaction(() => {
      const rows = this.db.prepare("SELECT data FROM games WHERE status='paused'").all();
      for (const row of rows) {
        const game = read(row)!;
        if (!game.expired && game.expiresAt !== null && Date.parse(game.expiresAt) <= now) {
          game.expired = true;
          game.state = null;
          this.save(game);
        }
      }
    });
  }
  private ensureLive(game: RecordData): void {
    if (game.expired) throw new ApiError(410, 'SAVE_EXPIRED', 'La sauvegarde a expiré');
  }
  get(player: string, id: string): Game {
    const now = this.clock(); this.expire(now);
    const game = this.owned(player, id); this.ensureLive(game);
    return present(game, now);
  }
  list(player: string, page: number, pageSize: number, status?: Game['status'] | undefined) {
    const now = this.clock(); this.expire(now);
    const where = `player=? ${status ? 'AND status=?' : ''}
      ${status === 'paused' ? "AND json_extract(data, '$.expired') = 0" : ''}`;
    const params = status ? [player, status] : [player];
    const count = this.db.prepare(`SELECT count(*) AS total FROM games WHERE ${where}`).get(...params) as { total: number };
    const rows = this.db.prepare(`SELECT data FROM games WHERE ${where} ORDER BY created DESC, id ASC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize);
    return { page, pageSize, totalItems: count.total, totalPages: Math.ceil(count.total / pageSize),
      items: rows.map(row => present(read(row)!, now)) };
  }
  transition(player: string, id: string, action: 'pause' | 'resume' | 'finish', state?: State): Game {
    const now = this.clock(); this.expire(now);
    return this.transaction(() => {
      const game = this.owned(player, id); this.ensureLive(game);
      if (action === 'finish' && game.status === 'finished') return present(game, now);
      const expected = action === 'resume' ? 'paused' : 'in_progress';
      if (game.status !== expected) throw new ApiError(409, 'INVALID_STATE', 'Transition impossible depuis cet état');
      if (action !== 'resume' && (!state || !this.engine.validateState(present(game, now), state))) {
        throw new ApiError(400, 'BAD_REQUEST', 'État de jeu invalide');
      }
      if (action === 'resume') {
        game.activeSince = now; game.status = 'in_progress'; game.expiresAt = null;
      } else {
        game.elapsed += Math.max(0, now - game.activeSince!); game.activeSince = null;
        game.state = structuredClone(state!);
        if (action === 'pause') {
          game.status = 'paused'; game.expiresAt = new Date(now + dayMs).toISOString();
        } else {
          const score = this.engine.finalScore(present(game, now), state!);
          if (!Number.isSafeInteger(score) || score < 0) throw new ApiError(400, 'BAD_REQUEST', 'Fin de partie non valide');
          game.status = 'finished'; game.score = score; game.finishedAt = new Date(now).toISOString();
          game.hubDelivery = game.mode === 'normal' ? 'pending' : 'not_applicable';
          if (game.mode === 'normal') this.db.prepare('INSERT INTO hub_outbox(game_id) VALUES (?)').run(game.id);
        }
      }
      this.save(game);
      return present(game, now);
    });
  }
  leaderboard(scope: 'general' | 'daily', date: string | null, page: number, pageSize: number) {
    const order = "json_extract(data, '$.score') DESC, json_extract(data, '$.elapsed') ASC, json_extract(data, '$.finishedAt') ASC, id ASC";
    const cte = `WITH best AS (SELECT id, player, data, ROW_NUMBER() OVER (PARTITION BY player ORDER BY ${order}) AS n
      FROM games WHERE mode='normal' AND status='finished' AND kind=? ${scope === 'daily' ? 'AND challenge_date=?' : ''})`;
    const params = scope === 'daily' ? ['daily', date!] : ['free'];
    const { total } = this.db.prepare(`${cte} SELECT count(*) AS total FROM best WHERE n=1`).get(...params) as { total: number };
    const rows = this.db.prepare(`${cte} SELECT data, ROW_NUMBER() OVER (ORDER BY ${order}) AS rank FROM best
      WHERE n=1 ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize);
    return { scope, date, page, pageSize, totalItems: total, totalPages: Math.ceil(total / pageSize),
      items: rows.map(row => {
        const game = read(row)!;
        return { rank: row.rank, gameId: game.id, playerId: game.playerId, score: game.score!, durationMs: game.elapsed };
      }) };
  }
  async deliverHub(hub: HubIntegration): Promise<number> {
    // A durable lease prevents two local workers from delivering the same batch concurrently.
    let delivered = 0;
    for (let i = 0; i < 20; i++) {
      const now = this.clock();
      const job = this.transaction(() => {
        const row = this.db.prepare(`SELECT game_id, attempts FROM hub_outbox
          WHERE next_try<=? AND lease_until<=? ORDER BY game_id LIMIT 1`).get(now, now) as
          { game_id: string; attempts: number } | undefined;
        if (row) this.db.prepare('UPDATE hub_outbox SET lease_until=? WHERE game_id=?').run(now + 30_000, row.game_id);
        return row;
      });
      if (!job) break;
      try {
        const record = read(this.db.prepare('SELECT data FROM games WHERE id=?').get(job.game_id))!;
        const game = present(record, now);
        const payload = { ...hub.payload(game), durationMs: game.durationMs };
        const playerToken = await hub.tokenForPlayer(game.playerId);
        if (!playerToken || !hub.gameKey) throw new Error('Identifiants hub indisponibles');
        const response = await fetch(hub.url, { method: 'POST', redirect: 'error',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${playerToken}`,
            'X-Game-Key': hub.gameKey, 'Idempotency-Key': game.id },
          body: JSON.stringify(payload), signal: AbortSignal.timeout(5_000) });
        await response.body?.cancel();
        if (!response.ok) throw new Error('Hub indisponible');
        this.transaction(() => {
          const current = read(this.db.prepare('SELECT data FROM games WHERE id=?').get(game.id))!;
          current.hubDelivery = 'sent'; this.save(current);
          this.db.prepare('DELETE FROM hub_outbox WHERE game_id=?').run(game.id);
        });
        delivered++;
      } catch {
        const retryAt = this.clock() + Math.min(60_000, 1000 * 2 ** Math.min(job.attempts, 6));
        this.db.prepare('UPDATE hub_outbox SET attempts=attempts+1, next_try=?, lease_until=0 WHERE game_id=?').run(retryAt, job.game_id);
      }
    }
    return delivered;
  }
}
