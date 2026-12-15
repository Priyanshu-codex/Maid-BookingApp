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

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || process.env.VERCEL_PROJECT_ID || 'maideasy-session-signing-key';
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(payloadB64).digest('base64url');
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const db = getDb();
  const rawToken = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DURATION_DAYS * 24 * 60 * 60 * 1000);
  const expiresAt = expires.toISOString();

  let token = rawToken;
  if (process.env.VERCEL === '1') {
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (userRow) {
      const user = rowToUser(userRow);
      const payloadB64 = Buffer.from(JSON.stringify({ u: user, exp: expiresAt }), 'utf8').toString('base64url');
      token = `${rawToken}.${payloadB64}.${signPayload(payloadB64)}`;
    }
  }

  const tokenHash = hashToken(token);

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

    let sessionRow = db
      .prepare('SELECT user_id, expires_at FROM sessions WHERE id = ? AND expires_at > ?')
      .get(tokenHash, now) as { user_id: string; expires_at: string } | undefined;

    // On Vercel serverless ephemeral /tmp containers, re-hydrate verified signed session if needed
    if (!sessionRow && process.env.VERCEL === '1' && token.includes('.')) {
      const parts = token.split('.');
      if (parts.length === 3) {
        const [, payloadB64, sig] = parts;
        const expected = signPayload(payloadB64);
        const sigBuf = Buffer.from(sig);
        const expBuf = Buffer.from(expected);
        if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) {
          const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
            u?: User;
            exp?: string;
          };
          if (parsed?.u?.id && parsed.exp && parsed.exp > now) {
            const u = parsed.u;
            db.prepare(
              `INSERT OR IGNORE INTO users (id, role, name, phone, email, photo_url, location, city, area, address, status, approval_status, profile_completed, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              u.id,
              u.role,
              u.name,
              u.phone,
              u.email ?? null,
              u.photoUrl ?? null,
              u.location ?? null,
              u.city ?? null,
              u.area ?? null,
              u.address ?? null,
              u.status || 'active',
              u.approvalStatus || 'approved',
              u.profileCompleted ? 1 : 0,
              u.createdAt || now,
              u.updatedAt || now
            );
            if (u.role === 'customer') {
              db.prepare(
                `INSERT OR IGNORE INTO customers (id, user_id, preferred_area, saved_maids, total_bookings, created_at, updated_at)
                 VALUES (?, ?, ?, '[]', 0, ?, ?)`
              ).run(u.id, u.id, u.area ?? null, now, now);
            }
            db.prepare(
              'INSERT OR IGNORE INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
            ).run(tokenHash, u.id, parsed.exp, now);
            sessionRow = { user_id: u.id, expires_at: parsed.exp };
          }
        }
      }
    }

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
