import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getDb } from './db';
import { rowToUser } from './mappers';
import type { User, UserRole } from '../types';

export const SESSION_COOKIE_NAME = 'maideasy_session';
const SESSION_DURATION_DAYS = 30;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function hashSensitiveId(value: string): string {
  const secret = process.env.SESSION_SECRET || 'maideasy-local-aadhaar-salt';
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DURATION_DAYS * 24 * 60 * 60 * 1000);
  const expiresAt = expires.toISOString();

  // Prune expired sessions opportunistically
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
  db.prepare('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt,
    now.toISOString()
  );

  return { token, expiresAt };
}

export function deleteSessionByToken(token: string | undefined): void {
  if (!token) return;
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE id = ?').run(hashToken(token));
}

function isHttpsRequest(req?: Request): boolean {
  if (!req) return false;
  const proto = req.headers.get('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim().toLowerCase() === 'https';
  return req.url.startsWith('https://');
}

export function attachSessionCookie(res: NextResponse, token: string, expiresAt: string, req?: Request): void {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    expires: new Date(expiresAt),
  });
}

export function clearSessionCookie(res: NextResponse, req?: Request): void {
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: 0,
  });
}

export async function getSessionUser(): Promise<User | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!token) return null;

    const db = getDb();
    const tokenHash = hashToken(token);
    const now = new Date().toISOString();

    const sessionRow = db
      .prepare('SELECT user_id, expires_at FROM sessions WHERE id = ? AND expires_at > ?')
      .get(tokenHash, now) as { user_id: string; expires_at: string } | undefined;

    if (!sessionRow) return null;

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(sessionRow.user_id);
    if (!userRow) return null;

    const user = rowToUser(userRow);

    // Keep maid approvalStatus synced with maids table
    if (user.role === 'maid') {
      const maidRow = db
        .prepare('SELECT approval_status, rejection_reason FROM maids WHERE user_id = ?')
        .get(user.id) as { approval_status?: string; rejection_reason?: string } | undefined;
      if (maidRow?.approval_status) {
        user.approvalStatus = maidRow.approval_status as User['approvalStatus'];
      }
      if (maidRow?.rejection_reason) {
        user.rejectionReason = maidRow.rejection_reason;
      }
    }

    return user;
  } catch {
    return null;
  }
}

export async function requireAuth(allowedRoles?: UserRole[]): Promise<
  | { user: User; error?: undefined }
  | { user?: undefined; error: NextResponse }
> {
  const user = await getSessionUser();
  if (!user) {
    return {
      error: NextResponse.json({ error: 'Authentication required.' }, { status: 401 }),
    };
  }
  if (user.status === 'suspended') {
    return {
      error: NextResponse.json({ error: 'Account is suspended.' }, { status: 403 }),
    };
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return {
      error: NextResponse.json({ error: 'Forbidden: insufficient permissions.' }, { status: 403 }),
    };
  }
  return { user };
}

export function normalizeIdentifier(emailOrPhone: string): { email?: string; phone?: string } {
  const trimmed = emailOrPhone.trim();
  if (trimmed.includes('@')) {
    return { email: trimmed.toLowerCase() };
  }
  const digits = trimmed.replace(/\D/g, '');
  return { phone: digits || trimmed };
}
