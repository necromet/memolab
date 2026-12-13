import { createHmac } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export interface AuthenticatedSession {
  userId?: string;
  username?: string;
  displayName?: string;
  role?: 'admin' | 'member';
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  res.setHeader?.('Cache-Control', 'no-store');
  const session = req.session as AuthenticatedSession | undefined;
  if (session?.userId) {
    return next();
  }
  return res.status(401).json({ error: 'Authentication required' });
}

export function sessionUserId(req: Request): string | undefined {
  return (req.session as AuthenticatedSession | undefined)?.userId;
}

export function sessionUnlockedModes(req: Request): string[] {
  return sessionUserId(req) ? ['notes', 'database', 'storage'] : [];
}

export function modePasswordVersion(mode: string): string {
  const secret = process.env.SESSION_SECRET || 'memolab-dev-session-secret';
  return createHmac('sha256', secret).update(`memolab:grant:${mode}`).digest('hex');
}

export function validSessionModes(session: any): string[] {
  return session?.userId ? ['notes', 'database', 'storage'] : [];
}
