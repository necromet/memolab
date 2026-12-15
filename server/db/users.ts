import { randomUUID } from 'node:crypto';
import { getOne, query, transaction } from './pg';
import { hashPassword, verifyPassword } from '../lib/passwords';
import { browserSetupAllowed, strongAdminPassword } from '../lib/securityConfig';

export interface UserRecord {
  id: string;
  username: string;
  display_name: string;
  password_hash: string | null;
  role: 'admin' | 'member';
  created_at: string;
  updated_at: string;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  hasPassword: boolean;
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name || user.username,
    role: user.role,
    hasPassword: Boolean(user.password_hash),
  };
}

export function sanitizeOAuthUsername(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/@.*$/, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 52);
  if (cleaned.length >= 2) return cleaned;
  return `user-${randomUUID().slice(0, 8)}`;
}

export async function findOrCreateOAuthUser(input: {
  provider: 'github' | 'google';
  providerUserId: string;
  preferredUsername: string;
  displayName?: string;
  email?: string | null;
  avatarUrl?: string | null;
  allowSignup: boolean;
}): Promise<UserRecord> {
  return transaction(async (sql) => {
    const linked = await sql(
      `SELECT u.*
       FROM user_oauth_identities oi
       JOIN users u ON u.id = oi.user_id
       WHERE oi.provider = $1 AND oi.provider_user_id = $2
       LIMIT 1`,
      [input.provider, input.providerUserId],
    );
    if (linked.rows[0]) {
      await sql(
        `UPDATE user_oauth_identities
         SET email = COALESCE($3, email), avatar_url = COALESCE($4, avatar_url)
         WHERE provider = $1 AND provider_user_id = $2`,
        [input.provider, input.providerUserId, input.email ?? null, input.avatarUrl ?? null],
      );
      return linked.rows[0] as UserRecord;
    }

    if (!input.allowSignup) {
      throw Object.assign(new Error('New account sign-ups via OAuth are disabled on this instance.'), { status: 403 });
    }

    await sql('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');

    // Re-check inside lock in case of concurrent callbacks.
    const rechecked = await sql(
      `SELECT u.*
       FROM user_oauth_identities oi
       JOIN users u ON u.id = oi.user_id
       WHERE oi.provider = $1 AND oi.provider_user_id = $2
       LIMIT 1`,
      [input.provider, input.providerUserId],
    );
    if (rechecked.rows[0]) return rechecked.rows[0] as UserRecord;

    const base = sanitizeOAuthUsername(input.preferredUsername);
    let username = base;
    for (let attempt = 1; attempt <= 500; attempt++) {
      const exists = await sql('SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1', [username]);
      if (exists.rowCount === 0) break;
      const suffix = `-${attempt + 1}`;
      username = `${base.slice(0, 64 - suffix.length)}${suffix}`;
      if (attempt === 500) {
        username = `${base.slice(0, 55)}-${randomUUID().slice(0, 8)}`;
      }
    }

    const displayName = (input.displayName || username).trim().slice(0, 120) || username;
    const id = `user_${randomUUID()}`;
    const created = await sql(
      `INSERT INTO users (id, username, display_name, password_hash, role)
       VALUES ($1, $2, $3, NULL, 'member')
       RETURNING *`,
      [id, username, displayName],
    );
    await sql(
      `INSERT INTO user_oauth_identities (provider, provider_user_id, user_id, email, avatar_url)
       VALUES ($1, $2, $3, $4, $5)`,
      [input.provider, input.providerUserId, id, input.email ?? null, input.avatarUrl ?? null],
    );
    return created.rows[0] as UserRecord;
  });
}

export async function countUsers(): Promise<number> {
  const row = await getOne<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
  return Number(row?.count || 0);
}

export async function findUserByUsername(username: string): Promise<UserRecord | undefined> {
  return getOne<UserRecord>('SELECT * FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1', [username.trim()]);
}

export async function findUserById(id: string): Promise<UserRecord | undefined> {
  return getOne<UserRecord>('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
}

export async function createUser(input: {
  username: string;
  password: string;
  displayName?: string;
  role?: 'admin' | 'member';
}): Promise<UserRecord> {
  const username = input.username.trim();
  const displayName = (input.displayName ?? username).trim().slice(0, 120) || username;
  const role = input.role ?? 'member';
  const id = `user_${randomUUID()}`;
  const passwordHash = await hashPassword(input.password);
  const result = await query<UserRecord>(
    `INSERT INTO users (id, username, display_name, password_hash, role)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [id, username, displayName, passwordHash, role],
  );
  return result.rows[0];
}

export async function verifyUserCredentials(username: string, password: string): Promise<UserRecord | null> {
  const user = await findUserByUsername(username);
  if (!user || !user.password_hash) return null;
  const valid = await verifyPassword(password, user.password_hash);
  return valid ? user : null;
}

export async function createFirstAdmin(input: { username: string; password: string; displayName?: string }) {
  return transaction(async (sql) => {
    // The bootstrap process and browser setup share this lock across server instances.
    await sql('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    if (await countUsers() > 0) return undefined;
    return createUser({ ...input, role: 'admin' });
  });
}

export async function updateUserPassword(userId: string, newPassword: string): Promise<void> {
  const passwordHash = await hashPassword(newPassword);
  await query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [userId, passwordHash]);
}

export async function bootstrapAdminUserFromEnv(): Promise<void> {
  if (await getOne("SELECT id FROM users WHERE role = 'admin' LIMIT 1")) return;
  const username = process.env.MEMOLAB_ADMIN_USERNAME?.trim();
  const password = process.env.MEMOLAB_ADMIN_PASSWORD;
  const required = !browserSetupAllowed();
  if (username && password) {
    if (!/^[a-zA-Z0-9._-]{2,64}$/.test(username) ||
        (required ? !strongAdminPassword(password) : password.length < 8 || password.length > 128)) {
      throw new Error('Set a valid MEMOLAB_ADMIN_USERNAME and a strong MEMOLAB_ADMIN_PASSWORD for first startup');
    }
    const admin = await createFirstAdmin({ username, password });
    if (admin) {
      console.log(`[auth] Seeded initial admin user "${admin.username}" from environment`);
      return;
    }
  }
  if (required && !await getOne("SELECT id FROM users WHERE role = 'admin' LIMIT 1")) {
    throw new Error('An admin account is required. Set MEMOLAB_ADMIN_USERNAME and MEMOLAB_ADMIN_PASSWORD before starting with an empty database.');
  }
}
