import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import express from 'express';
import { hashPassword, verifyPassword } from '../../server/lib/passwords';
import { requireAuth, sessionUserId } from '../../server/middleware/auth';
import { createAuthRouter } from '../../server/routes/auth';
import { pool } from '../../server/db/pg';
import { allowedOrigins, sessionCookieOptions } from '../../server/lib/origins';
import { validateSecurityConfig } from '../../server/lib/securityConfig';

test('scrypt password hashing verifies matching passwords, rejects wrong passwords, and uses unique salts', async () => {
  const hashA = await hashPassword('correct-horse-battery');
  const hashB = await hashPassword('correct-horse-battery');

  assert.notEqual(hashA, hashB);
  assert.match(hashA, /^scrypt:v1:[a-f0-9]{32}:[a-f0-9]{128}$/);
  assert.equal(await verifyPassword('correct-horse-battery', hashA), true);
  assert.equal(await verifyPassword('wrong-password', hashA), false);
  assert.equal(await verifyPassword('correct-horse-battery', 'invalid-hash'), false);
});

test('production rejects template secrets and uses secure cookies and explicit origins', () => {
  const env = {
    NODE_ENV: 'production',
    PUBLIC_ORIGIN: 'https://demo.example.com',
    SESSION_SECRET: 'dev-session-secret-change-before-production',
    DB_ENCRYPTION_KEY: 'b63d327a05df6d84f2beaf3491bef0a9',
  };
  assert.throws(() => validateSecurityConfig(env), /SESSION_SECRET/);
  env.SESSION_SECRET = '9ed835d083fcfd47f2833775b7dc07a8';
  assert.doesNotThrow(() => validateSecurityConfig(env));
  assert.throws(() => validateSecurityConfig({ ...env, COOKIE_SECURE: 'false' }), /COOKIE_SECURE/);
  assert.throws(() => validateSecurityConfig({ ...env, PUBLIC_ORIGIN: 'http://demo.example.com' }), /PUBLIC_ORIGIN/);
  assert.throws(() => validateSecurityConfig({ ...env, PG_PASSWORD: 'memolab' }), /PG_PASSWORD/);
  assert.deepEqual(allowedOrigins(env), ['https://demo.example.com']);
  assert.equal(sessionCookieOptions(env).secure, true);
});

test('auth router handles first-run setup, member registration, sign-in, and public demo access', async () => {
  const users: Array<{
    id: string;
    username: string;
    display_name: string;
    password_hash: string;
    role: string;
    is_active: boolean;
    created_at: Date;
    updated_at: Date;
    last_login_at: Date | null;
  }> = [];

  const originalQuery = pool.query;
  const originalConnect = pool.connect;
  pool.query = (async (sql: string, params: any[] = []) => {
    const q = sql.toLowerCase();
    if (/^(begin|commit|rollback|lock table )/.test(q)) return { rows: [] };
    if (q.includes('count(*)')) {
      return { rows: [{ count: String(users.length) }] };
    }
    if (q.includes('insert into users')) {
      const [id, username, displayName, passwordHash, role] = params;
      if (users.some(u => u.username.toLowerCase() === String(username).toLowerCase())) {
        throw Object.assign(new Error('duplicate username'), { code: '23505' });
      }
      const row = {
        id,
        username,
        display_name: displayName,
        password_hash: passwordHash,
        role,
        is_active: true,
        created_at: new Date(),
        updated_at: new Date(),
        last_login_at: null,
      };
      users.push(row);
      return { rows: [row] };
    }
    if (q.includes('lower(username) = lower($1)')) {
      const found = users.filter(u => u.username.toLowerCase() === String(params[0]).toLowerCase() && u.is_active);
      return { rows: found };
    }
    if (q.includes('update users set last_login_at')) {
      return { rows: [] };
    }
    if (q.includes('from users where id = $1')) {
      const found = users.filter(u => u.id === params[0] && u.is_active);
      return { rows: found };
    }
    if (q.includes('update users set password_hash')) {
      const u = users.find(item => item.id === params[1]);
      if (u) u.password_hash = params[0];
      return { rows: [] };
    }
    throw new Error(`Unexpected SQL in auth test: ${sql}`);
  }) as any;
  pool.connect = (async () => ({ query: pool.query, release() {} })) as any;

  let sessionUser: string | undefined;
  let sessionRole: string | undefined;
  const previousDemoMode = process.env.MEMOLAB_DEMO_MODE;
  const previousRegistration = process.env.MEMOLAB_ALLOW_REGISTRATION;
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.session = {
      get userId() {
        return sessionUser;
      },
      set userId(val: string | undefined) {
        sessionUser = val;
      },
      get role() {
        return sessionRole;
      },
      set role(val: string | undefined) {
        sessionRole = val;
      },
      regenerate(cb: (err?: unknown) => void) {
        cb();
      },
      destroy(cb: (err?: unknown) => void) {
        sessionUser = undefined;
        sessionRole = undefined;
        cb();
      },
      save(cb: (err?: unknown) => void) {
        cb();
      },
    };
    next();
  });
  app.use('/api/auth', createAuthRouter('test-secret'));
  app.get('/api/notes', requireAuth, (req, res) => {
    res.json({ userId: sessionUserId(req) });
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    // Protected route rejects before setup/login
    const unauthNotes = await fetch(`${base}/api/notes`);
    assert.equal(unauthNotes.status, 401);

    // /me reports setupRequired = true when users table is empty
    const meBefore = await (await fetch(`${base}/api/auth/me`)).json();
    assert.equal(meBefore.authenticated, false);
    assert.equal(meBefore.setupRequired, true);

    // First-run setup creates admin user and signs in
    const setupRes = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'strong-password-123', displayName: 'Admin' }),
    });
    assert.equal(setupRes.status, 200);
    const setupJson = await setupRes.json();
    assert.equal(setupJson.user.username, 'admin');
    assert.equal(setupJson.user.role, 'admin');

    // Second setup attempt is rejected with 403
    const setupAgain = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'second', password: 'strong-password-123' }),
    });
    assert.equal(setupAgain.status, 403);

    // Protected route now succeeds
    const authNotes = await fetch(`${base}/api/notes`);
    assert.equal(authNotes.status, 200);

    // Logout clears session
    const logoutRes = await fetch(`${base}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    assert.equal((await fetch(`${base}/api/notes`)).status, 401);

    // Login fails with bad password, succeeds with correct password
    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'strong-password-123' }),
    });
    assert.equal(goodLogin.status, 200);
    assert.equal((await fetch(`${base}/api/notes`)).status, 200);

    // A new member can register, sign out, then sign back in to the same workspace.
    await fetch(`${base}/api/auth/logout`, { method: 'POST' });
    process.env.MEMOLAB_ALLOW_REGISTRATION = 'true';
    const credentials = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'jo', password: 'member-password-123' }),
    };
    assert.equal((await (await fetch(`${base}/api/auth/me`)).json()).allowRegistration, true);
    const signup = await fetch(`${base}/api/auth/register`, credentials);
    assert.equal(signup.status, 200);
    const { user: registered } = await signup.json();
    assert.equal(registered.role, 'member');
    assert.equal(registered.username, 'jo');
    assert.equal((await (await fetch(`${base}/api/notes`)).json()).userId, registered.id);
    await fetch(`${base}/api/auth/logout`, { method: 'POST' });
    assert.equal((await fetch(`${base}/api/notes`)).status, 401);
    assert.equal((await fetch(`${base}/api/auth/register`, credentials)).status, 409);
    const returning = await fetch(`${base}/api/auth/login`, credentials);
    assert.equal(returning.status, 200);
    assert.equal((await returning.json()).user.id, registered.id);
    assert.equal((await (await fetch(`${base}/api/notes`)).json()).userId, registered.id);

    // Demo mode permits the existing admin session only.
    sessionUser = users[0].id;
    sessionRole = 'admin';
    process.env.MEMOLAB_DEMO_MODE = 'true';
    assert.equal((await fetch(`${base}/api/notes`)).status, 200);

    sessionUser = registered.id;
    sessionRole = 'member';
    assert.equal((await fetch(`${base}/api/notes`)).status, 403);

    const demoSession = await (await fetch(`${base}/api/auth/me`)).json();
    assert.equal(demoSession.demoEditorEnabled, true);
    assert.equal(demoSession.authenticated, false);
    assert.equal(demoSession.setupRequired, false);
    assert.equal(demoSession.allowRegistration, false);

    for (const [route, status] of [['login', 401], ['register', 403], ['setup', 403]] as const) {
      const response = await fetch(`${base}/api/auth/${route}`, credentials);
      assert.equal(response.status, status);
    }
  } finally {
    if (previousDemoMode === undefined) delete process.env.MEMOLAB_DEMO_MODE;
    else process.env.MEMOLAB_DEMO_MODE = previousDemoMode;
    if (previousRegistration === undefined) delete process.env.MEMOLAB_ALLOW_REGISTRATION;
    else process.env.MEMOLAB_ALLOW_REGISTRATION = previousRegistration;
    pool.query = originalQuery;
    pool.connect = originalConnect;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
