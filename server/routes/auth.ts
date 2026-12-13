import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { SESSION_COOKIE_NAME, sessionCookieOptions } from '../lib/origins';
import { countUsers, createUser, findUserById, toPublicUser, updateUserPassword, verifyUserCredentials } from '../db/users';
import { verifyPassword } from '../lib/passwords';
import type { AuthenticatedSession } from '../middleware/auth';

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
  const allowRegistration = () => process.env.MEMOLAB_ALLOW_REGISTRATION === 'true';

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
          allowRegistration: allowRegistration(),
          user,
        });
      });
    });
  };

  router.get('/me', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const session = req.session as AuthenticatedSession | undefined;
      const totalUsers = await countUsers();
      const setupRequired = totalUsers === 0;
      const userRecord = session?.userId ? await findUserById(session.userId) : undefined;
      if (!userRecord && session?.userId) {
        delete session.userId;
      }
      const user = userRecord ? toPublicUser(userRecord) : null;
      res.json({
        authenticated: Boolean(user),
        setupRequired,
        allowRegistration: allowRegistration(),
        user,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Could not verify session' });
    }
  });

  router.post('/setup', async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account details' });
    }
    try {
      const totalUsers = await countUsers();
      if (totalUsers > 0) {
        return res.status(403).json({ error: 'Initial admin setup is already complete. Please sign in.' });
      }
      const created = await createUser({
        username: parsed.data.username,
        password: parsed.data.password,
        displayName: parsed.data.displayName,
        role: 'admin',
      });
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
      const totalUsers = await countUsers();
      if (totalUsers === 0) {
        return res.status(409).json({ error: 'No accounts exist yet. Complete initial setup first.' });
      }
      const user = await verifyUserCredentials(parsed.data.username, parsed.data.password);
      if (!user) {
        return res.status(401).json({ error: 'Invalid username or password' });
      }
      establishSession(req, res, toPublicUser(user));
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Sign-in failed' });
    }
  });

  router.post('/register', async (req, res) => {
    if (!allowRegistration()) {
      return res.status(403).json({ error: 'Public registration is disabled on this Memolab instance.' });
    }
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details' });
    }
    try {
      const totalUsers = await countUsers();
      const created = await createUser({
        username: parsed.data.username,
        password: parsed.data.password,
        displayName: parsed.data.displayName,
        role: totalUsers === 0 ? 'admin' : 'member',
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
      const valid = await verifyPassword(parsed.data.currentPassword, user.password_hash);
      if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });
      await updateUserPassword(user.id, parsed.data.newPassword);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Could not update password' });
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
