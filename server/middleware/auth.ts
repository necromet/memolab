import { createHmac } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { demoModeEnabled } from '../lib/securityConfig';

export interface AuthenticatedSession {
  userId?: string;
  username?: string;
  displayName?: string;
  role?: 'admin' | 'member';
  starVisitorId?: string;
  oauth?: {
    provider: 'github' | 'google';
    state: string;
    codeVerifier: string;
    returnTo: string;
    createdAt: number;
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  res.setHeader?.('Cache-Control', 'no-store');
  const session = req.session as AuthenticatedSession | undefined;
  if (session?.userId) {
    if (demoModeEnabled() && session.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator access required.' });
    }
    return next();
  }
  return res.status(401).json({ error: 'Authentication required' });
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  res.setHeader?.('Cache-Control', 'no-store');
  const session = req.session as AuthenticatedSession | undefined;
  if (!session?.userId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (session.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator access required.' });
  }
  return next();
}

export function sessionUserId(req: Request): string | undefined {
  return (req.session as AuthenticatedSession | undefined)?.userId;
}

export function isAdminSession(req: Request): boolean {
  return (req.session as AuthenticatedSession | undefined)?.role === 'admin';
}

export function sessionUnlockedModes(req: Request): string[] {
  const session = req.session as AuthenticatedSession | undefined;
  if (!session?.userId) return [];
  return session.role === 'admin' ? ['notes', 'database', 'storage'] : ['notes'];
}

export function modePasswordVersion(mode: string): string {
  const secret = process.env.SESSION_SECRET || 'memolab-dev-session-secret';
  return createHmac('sha256', secret).update(`memolab:grant:${mode}`).digest('hex');
}

export function validSessionModes(session: any): string[] {
  if (!session?.userId) return [];
  return session.role === 'admin' ? ['notes', 'database', 'storage'] : ['notes'];
}
