import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { defaultPublicOrigin } from '@memolab/config';
import type { OAuthProvider } from '../lib/securityConfig';

export interface OAuthProfile {
  provider: OAuthProvider;
  providerUserId: string;
  preferredUsername: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
}

export interface OAuthProviderCredentials {
  clientId: string;
  clientSecret: string;
}

export function isOAuthProvider(value: string): value is OAuthProvider {
  return value === 'github' || value === 'google';
}

export function getOAuthCredentials(
  provider: OAuthProvider,
  env: NodeJS.ProcessEnv = process.env,
): OAuthProviderCredentials | null {
  const prefix = provider === 'github' ? 'OAUTH_GITHUB' : 'OAUTH_GOOGLE';
  const clientId = env[`${prefix}_CLIENT_ID`]?.trim();
  const clientSecret = env[`${prefix}_CLIENT_SECRET`]?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function oauthCallbackUrl(provider: OAuthProvider, env: NodeJS.ProcessEnv = process.env): string {
  const origin = env.PUBLIC_ORIGIN?.trim() || defaultPublicOrigin();
  return new URL(`/api/auth/oauth/${provider}/callback`, origin).href;
}

export function generateOAuthChallenge(): { state: string; codeVerifier: string; codeChallenge: string } {
  const state = randomBytes(24).toString('base64url');
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { state, codeVerifier, codeChallenge };
}

export function verifyOAuthState(expected: string | undefined, received: string | undefined): boolean {
  if (!expected || !received) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildOAuthAuthorizeUrl(
  provider: OAuthProvider,
  options: { state: string; codeChallenge: string; env?: NodeJS.ProcessEnv },
): string {
  const creds = getOAuthCredentials(provider, options.env);
  if (!creds) {
    throw Object.assign(new Error(`${provider} OAuth is not configured on this instance.`), { status: 404 });
  }
  const redirectUri = oauthCallbackUrl(provider, options.env);
  if (provider === 'github') {
    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', creds.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', 'read:user user:email');
    url.searchParams.set('state', options.state);
    url.searchParams.set('code_challenge', options.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.href;
  }
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', creds.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', options.state);
  url.searchParams.set('code_challenge', options.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.href;
}

export async function exchangeOAuthCodeForProfile(
  provider: OAuthProvider,
  code: string,
  codeVerifier: string,
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<OAuthProfile> {
  const creds = getOAuthCredentials(provider, options.env);
  if (!creds) {
    throw Object.assign(new Error(`${provider} OAuth is not configured on this instance.`), { status: 404 });
  }
  const fetchFn = options.fetchImpl ?? fetch;
  const redirectUri = oauthCallbackUrl(provider, options.env);

  if (provider === 'github') {
    const tokenRes = await fetchFn('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'MemoLab-OAuth',
      },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }),
    });
    const tokenData = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
    if (!tokenRes.ok || !tokenData.access_token) {
      throw Object.assign(new Error(tokenData.error_description || 'GitHub sign-in failed during token exchange.'), { status: 401 });
    }
    const profileRes = await fetchFn('https://api.github.com/user', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${tokenData.access_token}`,
        'User-Agent': 'MemoLab-OAuth',
      },
    });
    const profile = (await profileRes.json().catch(() => ({}))) as {
      id?: number | string;
      login?: string;
      name?: string | null;
      email?: string | null;
      avatar_url?: string | null;
    };
    if (!profileRes.ok || !profile.id || !profile.login) {
      throw Object.assign(new Error('Could not load your GitHub account profile.'), { status: 401 });
    }
    return {
      provider: 'github',
      providerUserId: String(profile.id),
      preferredUsername: profile.login,
      displayName: (profile.name || profile.login).trim(),
      email: profile.email || null,
      avatarUrl: profile.avatar_url || null,
    };
  }

  const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    }),
  });
  const tokenData = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw Object.assign(new Error(tokenData.error_description || 'Google sign-in failed during token exchange.'), { status: 401 });
  }
  const profileRes = await fetchFn('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${tokenData.access_token}`,
    },
  });
  const profile = (await profileRes.json().catch(() => ({}))) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  if (!profileRes.ok || !profile.sub) {
    throw Object.assign(new Error('Could not load your Google account profile.'), { status: 401 });
  }
  if (profile.email && profile.email_verified === false) {
    throw Object.assign(new Error('Your Google email must be verified to sign in.'), { status: 403 });
  }
  return {
    provider: 'google',
    providerUserId: String(profile.sub),
    preferredUsername: profile.email || profile.name || `google-${profile.sub.slice(0, 8)}`,
    displayName: (profile.name || profile.email || 'Google User').trim(),
    email: profile.email || null,
    avatarUrl: profile.picture || null,
  };
}
