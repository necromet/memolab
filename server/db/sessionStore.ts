import session from 'express-session';
import type { Pool } from 'pg';
import { SESSION_TTL_MS } from '../lib/origins';

/** Persistent sessions share Memolab's PostgreSQL connection. */
export class PostgresSessionStore extends session.Store {
  private cleanup: ReturnType<typeof setInterval>;

  constructor(private pool: Pool) {
    super();
    this.cleanup = setInterval(() => {
      this.pool.query('DELETE FROM web_sessions WHERE expires_at <= NOW()').catch(error => this.emit('error', error));
    }, 15 * 60 * 1000);
    this.cleanup.unref();
  }

  get(sid: string, callback: (error: any, session?: session.SessionData | null) => void) {
    this.pool.query('SELECT data FROM web_sessions WHERE sid = $1 AND expires_at > NOW()', [sid])
      .then(result => callback(null, result.rows[0]?.data ?? null), callback);
  }

  set(sid: string, value: session.SessionData, callback?: (error?: any) => void) {
    const expires = value.cookie.expires ? new Date(value.cookie.expires) : new Date(Date.now() + SESSION_TTL_MS);
    this.pool.query(
      'INSERT INTO web_sessions (sid, data, expires_at) VALUES ($1, $2::jsonb, $3) ON CONFLICT (sid) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at',
      [sid, JSON.stringify(value), expires],
    ).then(() => callback?.(), error => callback?.(error));
  }

  destroy(sid: string, callback?: (error?: any) => void) {
    this.pool.query('DELETE FROM web_sessions WHERE sid = $1', [sid])
      .then(() => callback?.(), error => callback?.(error));
  }

  touch(sid: string, value: session.SessionData, callback?: (error?: any) => void) {
    const expires = value.cookie.expires ? new Date(value.cookie.expires) : new Date(Date.now() + SESSION_TTL_MS);
    this.pool.query('UPDATE web_sessions SET expires_at = $2 WHERE sid = $1', [sid, expires])
      .then(() => callback?.(), error => callback?.(error));
  }

  close() {
    clearInterval(this.cleanup);
  }
}
