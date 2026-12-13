import { randomUUID } from 'node:crypto';
import { getOne, query } from './pg';
import { hashPassword, verifyPassword } from '../lib/passwords';

export interface UserRecord {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  role: 'admin' | 'member';
  created_at: string;
  updated_at: string;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name || user.username,
    role: user.role,
  };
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
  if (!user) return null;
  const valid = await verifyPassword(password, user.password_hash);
  return valid ? user : null;
}

export async function updateUserPassword(userId: string, newPassword: string): Promise<void> {
  const passwordHash = await hashPassword(newPassword);
  await query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [userId, passwordHash]);
}

export async function bootstrapAdminUserFromEnv(): Promise<void> {
  const username = process.env.MEMOLAB_ADMIN_USERNAME?.trim();
  const password = process.env.MEMOLAB_ADMIN_PASSWORD;
  if (!username || !password) return;
  const existingCount = await countUsers();
  if (existingCount > 0) return;
  if (password.length < 8) {
    console.warn('[auth] MEMOLAB_ADMIN_PASSWORD must be at least 8 characters; skipping auto-seed');
    return;
  }
  await createUser({ username, password, displayName: username, role: 'admin' });
  console.log(`[auth] Seeded initial admin user "${username}" from environment`);
}
