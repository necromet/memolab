import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOAuthAuthorizeUrl,
  exchangeOAuthCodeForProfile,
  generateOAuthChallenge,
  verifyOAuthState,
} from '../../server/services/oauth';
import { findOrCreateOAuthUser, sanitizeOAuthUsername } from '../../server/db/users';
import { configuredOAuthProviders, oauthSignupAllowed } from '../../server/lib/securityConfig';
import { requireAdmin, validSessionModes } from '../../server/middleware/auth';
import { pool } from '../../server/db/pg';

test('OAuth PKCE challenge and constant-time state verification work reliably', () => {
  const challenge = generateOAuthChallenge();
  assert.ok(challenge.state.length >= 24);
  assert.ok(challenge.codeVerifier.length >= 32);
  assert.ok(challenge.codeChallenge.length >= 32);
  assert.equal(verifyOAuthState(challenge.state, challenge.state), true);
  assert.equal(verifyOAuthState(challenge.state, challenge.state + 'x'), false);
  assert.equal(verifyOAuthState(challenge.state, undefined), false);
});

test('configuredOAuthProviders and oauthSignupAllowed respect env configuration and demo mode', () => {
  assert.deepEqual(configuredOAuthProviders({}), []);
  assert.equal(oauthSignupAllowed({}), false);

  const ghEnv = {
    OAUTH_GITHUB_CLIENT_ID: 'gh-id',
    OAUTH_GITHUB_CLIENT_SECRET: 'gh-secret',
    OAUTH_GOOGLE_CLIENT_ID: 'g-id',
    OAUTH_GOOGLE_CLIENT_SECRET: 'g-secret',
  };
  assert.deepEqual(configuredOAuthProviders(ghEnv), ['github', 'google']);
  assert.equal(oauthSignupAllowed(ghEnv), true);
  assert.equal(oauthSignupAllowed({ ...ghEnv, MEMOLAB_OAUTH_ALLOW_SIGNUP: 'false' }), false);
  assert.equal(oauthSignupAllowed({ ...ghEnv, MEMOLAB_DEMO_MODE: 'true' }), false);
});

test('buildOAuthAuthorizeUrl and exchangeOAuthCodeForProfile handle GitHub and Google flows', async () => {
  const env = {
    PUBLIC_ORIGIN: 'https://memo.example.com',
    OAUTH_GITHUB_CLIENT_ID: 'gh-id',
    OAUTH_GITHUB_CLIENT_SECRET: 'gh-secret',
    OAUTH_GOOGLE_CLIENT_ID: 'g-id',
    OAUTH_GOOGLE_CLIENT_SECRET: 'g-secret',
  };
  const ghUrl = new URL(buildOAuthAuthorizeUrl('github', { state: 'st1', codeChallenge: 'cc1', env }));
  assert.equal(ghUrl.origin, 'https://github.com');
  assert.equal(ghUrl.searchParams.get('redirect_uri'), 'https://memo.example.com/api/auth/oauth/github/callback');
  assert.equal(ghUrl.searchParams.get('code_challenge_method'), 'S256');

  const gUrl = new URL(buildOAuthAuthorizeUrl('google', { state: 'st2', codeChallenge: 'cc2', env }));
  assert.equal(gUrl.origin, 'https://accounts.google.com');
  assert.equal(gUrl.searchParams.get('redirect_uri'), 'https://memo.example.com/api/auth/oauth/google/callback');

  const mockFetch = (async (url: string) => {
    if (url.includes('github.com/login/oauth/access_token')) {
      return new Response(JSON.stringify({ access_token: 'gh-tok' }), { status: 200 });
    }
    if (url.includes('api.github.com/user')) {
      return new Response(JSON.stringify({ id: 42, login: 'Octo_Dev', name: 'Octo Dev', email: 'octo@example.com' }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'g-tok' }), { status: 200 });
    }
    if (url.includes('openidconnect.googleapis.com/v1/userinfo')) {
      return new Response(JSON.stringify({ sub: 'sub-99', email: 'ada@example.com', email_verified: true, name: 'Ada Lovelace' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

  const ghProfile = await exchangeOAuthCodeForProfile('github', 'code1', 'verifier1', { env, fetchImpl: mockFetch });
  assert.equal(ghProfile.provider, 'github');
  assert.equal(ghProfile.providerUserId, '42');
  assert.equal(ghProfile.preferredUsername, 'Octo_Dev');

  const gProfile = await exchangeOAuthCodeForProfile('google', 'code2', 'verifier2', { env, fetchImpl: mockFetch });
  assert.equal(gProfile.provider, 'google');
  assert.equal(gProfile.providerUserId, 'sub-99');
  assert.equal(gProfile.preferredUsername, 'ada@example.com');
});

test('sanitizeOAuthUsername strips email domain and unsafe chars', () => {
  assert.equal(sanitizeOAuthUsername('Ada.Lovelace+tag@gmail.com'), 'ada.lovelace-tag');
  assert.equal(sanitizeOAuthUsername('  __Octo_Cat__  '), 'octo_cat');
  assert.match(sanitizeOAuthUsername('!'), /^user-[a-f0-9]{8}$/);
});

test('findOrCreateOAuthUser suffixes colliding usernames without auto-merging password accounts and respects allowSignup', async () => {
  const users: any[] = [
    { id: 'user_admin', username: 'alice', display_name: 'Alice Local', password_hash: 'scrypt:local', role: 'admin' },
  ];
  const identities: any[] = [];
  const originalConnect = pool.connect;
  pool.connect = (async () => ({
    query: async (sql: string, params: any[] = []) => {
      const q = sql.trim().toLowerCase();
      if (/^(begin|commit|rollback|lock table)/.test(q)) return { rows: [], rowCount: 0 };
      if (q.includes('from user_oauth_identities')) {
        const match = identities.find(i => i.provider === params[0] && i.provider_user_id === params[1]);
        const user = match ? users.find(u => u.id === match.user_id) : null;
        return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
      }
      if (q.startsWith('update user_oauth_identities')) return { rows: [], rowCount: 1 };
      if (q.startsWith('select 1 from users where lower(username)')) {
        const found = users.some(u => u.username.toLowerCase() === String(params[0]).toLowerCase());
        return { rows: found ? [{ '?column?': 1 }] : [], rowCount: found ? 1 : 0 };
      }
      if (q.startsWith('insert into users')) {
        const rec = { id: params[0], username: params[1], display_name: params[2], password_hash: null, role: 'member' };
        users.push(rec);
        return { rows: [rec], rowCount: 1 };
      }
      if (q.startsWith('insert into user_oauth_identities')) {
        identities.push({ provider: params[0], provider_user_id: params[1], user_id: params[2], email: params[3] });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    release() {},
  })) as any;

  try {
    await assert.rejects(
      () => findOrCreateOAuthUser({
        provider: 'github',
        providerUserId: 'gh-1',
        preferredUsername: 'alice',
        displayName: 'Alice GitHub',
        allowSignup: false,
      }),
      /disabled/,
    );

    const created = await findOrCreateOAuthUser({
      provider: 'github',
      providerUserId: 'gh-1',
      preferredUsername: 'alice',
      displayName: 'Alice GitHub',
      allowSignup: true,
    });
    assert.equal(created.username, 'alice-2');
    assert.equal(created.role, 'member');
    assert.equal(created.password_hash, null);

    // Subsequent sign-in resolves the same linked OAuth user.
    const returning = await findOrCreateOAuthUser({
      provider: 'github',
      providerUserId: 'gh-1',
      preferredUsername: 'alice',
      displayName: 'Alice GitHub',
      allowSignup: false,
    });
    assert.equal(returning.id, created.id);
  } finally {
    pool.connect = originalConnect;
  }
});

test('requireAdmin and validSessionModes isolate member accounts from admin-only features', () => {
  assert.deepEqual(validSessionModes({ userId: 'u1', role: 'admin' }), ['notes', 'database', 'storage']);
  assert.deepEqual(validSessionModes({ userId: 'u2', role: 'member' }), ['notes']);
  assert.deepEqual(validSessionModes({}), []);

  let statusCode = 0;
  let calledNext = false;
  const mockRes = {
    setHeader() {},
    status(code: number) {
      statusCode = code;
      return { json() {} };
    },
  } as any;

  requireAdmin({ session: { userId: 'u2', role: 'member' } } as any, mockRes, () => { calledNext = true; });
  assert.equal(statusCode, 403);
  assert.equal(calledNext, false);

  statusCode = 0;
  requireAdmin({ session: { userId: 'u1', role: 'admin' } } as any, mockRes, () => { calledNext = true; });
  assert.equal(statusCode, 0);
  assert.equal(calledNext, true);
});
