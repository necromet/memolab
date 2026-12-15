import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { safeReturnPath } from '@memolab/config';
import { SESSION_COOKIE_NAME, sessionCookieOptions } from '../lib/origins';
import { countUsers, createFirstAdmin, createUser, findOrCreateOAuthUser, findUserById, toPublicUser, updateUserPassword, verifyUserCredentials } from '../db/users';
import { browserSetupAllowed, configuredOAuthProviders, demoModeEnabled, oauthSignupAllowed, publicRegistrationAllowed, strongAdminPassword } from '../lib/securityConfig';
import { verifyPassword } from '../lib/passwords';
import type { AuthenticatedSession } from '../middleware/auth';
import { buildOAuthAuthorizeUrl, exchangeOAuthCodeForProfile, generateOAuthChallenge, getOAuthCredentials, isOAuthProvider, verifyOAuthState } from '../services/oauth';

const usernameSchema = z
  .string()
  .trim()
  .min(2, 'Username must be at least 2 characters')
  .max(64, 'Username must be 64 characters or fewer')
  .regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, dots, underscores, and hyphens');

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be 128 characters or fewer');

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(64),
  password: z.string().min(1, 'Password is required').max(128),
});

const registerSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  displayName: z.string().trim().max(120).optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(128),
  newPassword: passwordSchema,
});

export function createAuthRouter(_secret?: string) {
  const router = Router();
  const establishSession = (req: Request, res: Response, user: ReturnType<typeof toPublicUser>) => {
    req.session.regenerate(regenErr => {
      if (regenErr) {
        res.status(500).json({ error: 'Failed to create session' });
        return;
      }
      const next = req.session as typeof req.session & AuthenticatedSession;
      next.userId = user.id;
      next.username = user.username;
      next.displayName = user.displayName;
      next.role = user.role;

      req.session.save(saveErr => {
        if (saveErr) {
          res.status(500).json({ error: 'Failed to save session' });
          return;
        }
        res.set('Cache-Control', 'no-store');
        res.json({
          success: true,
          authenticated: true,
          setupRequired: false,
          allowRegistration: publicRegistrationAllowed(),
          oauthProviders: configuredOAuthProviders(),
          oauthSignupAllowed: oauthSignupAllowed(),
          user,
        });
      });
    });
  };

  router.get('/me', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const session = req.session as AuthenticatedSession | undefined;
      const setupRequired = browserSetupAllowed() && await countUsers() === 0;
      const userRecord = session?.userId ? await findUserById(session.userId) : undefined;
      const user = userRecord && (!demoModeEnabled() || userRecord.role === 'admin') ? toPublicUser(userRecord) : null;
      if (!user && session?.userId) {
        delete session.userId;
      }
      res.json({
        authenticated: Boolean(user),
        setupRequired,
        allowRegistration: publicRegistrationAllowed(),
        oauthProviders: configuredOAuthProviders(),
        oauthSignupAllowed: oauthSignupAllowed(),
        demoEditorEnabled: demoModeEnabled(),
        user,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Could not verify session' });
    }
  });

  router.post('/setup', async (req, res) => {
    if (!browserSetupAllowed()) return res.status(403).json({ error: 'Browser-based account setup is disabled.' });
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account details' });
    }
    try {
      const created = await createFirstAdmin(parsed.data);
      if (!created) {
        return res.status(403).json({ error: 'Initial admin setup is already complete. Please sign in.' });
      }
      establishSession(req, res, toPublicUser(created));
    } catch (error: any) {
      if (error?.code === '23505') {
        return res.status(409).json({ error: 'An account already exists. Please sign in.' });
      }
      res.status(500).json({ error: error.message || 'Setup failed' });
    }
  });

  router.post('/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login request' });
    }
    try {
      const user = await verifyUserCredentials(parsed.data.username, parsed.data.password);
      if (!user || (demoModeEnabled() && user.role !== 'admin')) {
        return res.status(401).json({ error: 'Invalid username or password' });
      }
      establishSession(req, res, toPublicUser(user));
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Sign-in failed' });
    }
  });

  router.post('/register', async (req, res) => {
    if (!publicRegistrationAllowed()) {
      return res.status(403).json({ error: 'Public registration is disabled on this Memolab instance.' });
    }
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details' });
    }
    try {
      const totalUsers = await countUsers();
      if (totalUsers === 0) return res.status(409).json({ error: 'Initial account setup is required.' });
      const created = await createUser({
        username: parsed.data.username,
        password: parsed.data.password,
        displayName: parsed.data.displayName,
        role: 'member',
      });
      establishSession(req, res, toPublicUser(created));
    } catch (error: any) {
      if (error?.code === '23505') {
        return res.status(409).json({ error: 'That username is already taken.' });
      }
      res.status(500).json({ error: error.message || 'Registration failed' });
    }
  });

  router.post('/change-password', async (req, res) => {
    const session = req.session as AuthenticatedSession | undefined;
    if (!session?.userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password input' });
    }
    try {
      const user = await findUserById(session.userId);
      if (!user) return res.status(401).json({ error: 'User not found' });
      if (demoModeEnabled() && user.role !== 'admin') return res.status(403).json({ error: 'Administrator access required.' });
      if (user.role === 'admin' && !browserSetupAllowed() && !strongAdminPassword(parsed.data.newPassword)) {
        return res.status(400).json({ error: 'Use a unique password with at least 16 characters.' });
      }
      if (!user.password_hash) {
        return res.status(400).json({ error: 'Password login is not enabled for this OAuth account.' });
      }
      const valid = await verifyPassword(parsed.data.currentPassword, user.password_hash);
      if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });
      await updateUserPassword(user.id, parsed.data.newPassword);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Could not update password' });
    }
  });

  router.get('/oauth/:provider', (req, res) => {
    const provider = String(req.params.provider || '').toLowerCase();
    if (!isOAuthProvider(provider) || !getOAuthCredentials(provider)) {
      return res.redirect('/login?oauthError=' + encodeURIComponent('This sign-in provider is not configured.'));
    }
    if (demoModeEnabled()) {
      return res.redirect('/login?oauthError=' + encodeURIComponent('OAuth sign-in is disabled in demo mode.'));
    }
    const { state, codeVerifier, codeChallenge } = generateOAuthChallenge();
    const rawReturnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : '';
    const returnTo = safeReturnPath(rawReturnTo) || '/notes';
    const session = req.session as typeof req.session & AuthenticatedSession;
    session.oauth = {
      provider,
      state,
      codeVerifier,
      returnTo,
      createdAt: Date.now(),
    };
    req.session.save(err => {
      if (err) {
        return res.redirect('/login?oauthError=' + encodeURIComponent('Could not start OAuth sign-in.'));
      }
      try {
        const authorizeUrl = buildOAuthAuthorizeUrl(provider, { state, codeChallenge });
        res.redirect(authorizeUrl);
      } catch (error: any) {
        res.redirect('/login?oauthError=' + encodeURIComponent(error?.message || 'Could not start OAuth sign-in.'));
      }
    });
  });

  router.get('/oauth/:provider/callback', async (req, res) => {
    const provider = String(req.params.provider || '').toLowerCase();
    const fail = (message: string) =>
      res.redirect('/login?oauthError=' + encodeURIComponent(message));

    if (!isOAuthProvider(provider) || !getOAuthCredentials(provider)) {
      return fail('This sign-in provider is not configured.');
    }
    if (demoModeEnabled()) {
      return fail('OAuth sign-in is disabled in demo mode.');
    }
    if (typeof req.query.error === 'string' && req.query.error) {
      return fail('Sign-in was cancelled or denied by the provider.');
    }

    const session = req.session as typeof req.session & AuthenticatedSession;
    const pending = session.oauth;
    delete session.oauth;

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const receivedState = typeof req.query.state === 'string' ? req.query.state : '';
    const expired = !pending || Date.now() - pending.createdAt > 10 * 60 * 1000;
    if (expired || pending.provider !== provider || !verifyOAuthState(pending.state, receivedState) || !code) {
      return fail('Your sign-in session expired. Please try again.');
    }

    try {
      const profile = await exchangeOAuthCodeForProfile(provider, code, pending.codeVerifier);
      const userRecord = await findOrCreateOAuthUser({
        ...profile,
        allowSignup: oauthSignupAllowed(),
      });
      const publicUser = toPublicUser(userRecord);
      req.session.regenerate(regenErr => {
        if (regenErr) return fail('Could not create your session.');
        const next = req.session as typeof req.session & AuthenticatedSession;
        next.userId = publicUser.id;
        next.username = publicUser.username;
        next.displayName = publicUser.displayName;
        next.role = publicUser.role;
        req.session.save(saveErr => {
          if (saveErr) return fail('Could not save your session.');
          res.redirect(pending.returnTo || '/notes');
        });
      });
    } catch (error: any) {
      fail(error?.message || 'OAuth sign-in failed.');
    }
  });

  router.post('/logout', (req, res) => {
    req.session.destroy(err => {
      if (err) {
        return res.status(500).json({ error: 'Failed to destroy session' });
      }
      const { maxAge: _maxAge, ...cookieOptions } = sessionCookieOptions();
      res.clearCookie(SESSION_COOKIE_NAME, cookieOptions);
      return res.json({ success: true });
    });
  });

  return router;
}

export default createAuthRouter();
