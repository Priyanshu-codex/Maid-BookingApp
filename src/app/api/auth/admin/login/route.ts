import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import {
  attachSessionCookie,
  createSession,
  hashPassword,
  normalizeIdentifier,
  verifyPassword,
} from '@/lib/server/auth';
import { rowToUser } from '@/lib/server/mappers';
import { validateEmail } from '@/lib/utils';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      emailOrPhone?: string;
      password?: string;
    };

    const identifier = (body.emailOrPhone || '').trim();
    const password = body.password || '';

    if (!identifier || !password) {
      return NextResponse.json(
        { success: false, error: 'Email and password are required.' },
        { status: 400 }
      );
    }

    const db = getDb();
    const adminCountRow = db
      .prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin'")
      .get() as { count: number };
    const hasAdmin = Number(adminCountRow?.count ?? 0) > 0;

    const { email, phone } = normalizeIdentifier(identifier);

    // First-run secure administrator initialization
    if (!hasAdmin) {
      if (!email || !validateEmail(email)) {
        return NextResponse.json(
          { success: false, error: 'First-run setup requires a valid administrator email address.' },
          { status: 400 }
        );
      }
      if (password.length < 8) {
        return NextResponse.json(
          { success: false, error: 'Administrator password must be at least 8 characters long.' },
          { status: 400 }
        );
      }

      const existingEmail = db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
        .get(email);
      if (existingEmail) {
        return NextResponse.json(
          { success: false, error: 'This email is already associated with a non-admin account.' },
          { status: 409 }
        );
      }

      const now = new Date().toISOString();
      const adminId = `admin-${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO users (id, role, name, phone, email, password_hash, status, approval_status, profile_completed, created_at, updated_at)
         VALUES (?, 'admin', 'Platform Administrator', '9000000001', ?, ?, 'active', 'approved', 1, ?, ?)`
      ).run(adminId, email, hashPassword(password), now, now);

      const createdRow = db.prepare('SELECT * FROM users WHERE id = ?').get(adminId)!;
      const adminUser = rowToUser(createdRow);
      const { token, expiresAt } = createSession(adminUser.id);
      const res = NextResponse.json({
        success: true,
        initialized: true,
        isNewUser: false,
        role: 'admin',
        user: adminUser,
      });
      attachSessionCookie(res, token, expiresAt, req);
      return res;
    }

    // Standard admin login
    let row: Record<string, unknown> | undefined;
    if (email) {
      row = db.prepare('SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1').get(email);
    } else if (phone) {
      row = db.prepare('SELECT * FROM users WHERE phone = ? LIMIT 1').get(phone);
    }

    if (!row || !verifyPassword(password, row.password_hash as string | null)) {
      return NextResponse.json(
        { success: false, error: 'Invalid administrator credentials.' },
        { status: 401 }
      );
    }

    if (row.role !== 'admin') {
      return NextResponse.json(
        { success: false, error: 'Access Denied: You do not have administrator permissions.' },
        { status: 403 }
      );
    }

    if (row.status === 'suspended') {
      return NextResponse.json(
        { success: false, error: 'Administrator account is suspended.' },
        { status: 403 }
      );
    }

    const adminUser = rowToUser(row);
    const { token, expiresAt } = createSession(adminUser.id);
    const res = NextResponse.json({
      success: true,
      isNewUser: false,
      role: 'admin',
      user: adminUser,
    });
    attachSessionCookie(res, token, expiresAt, req);
    return res;
  } catch (err) {
    console.error('Admin login error:', err);
    return NextResponse.json(
      { success: false, error: 'Administrator authentication failed.' },
      { status: 500 }
    );
  }
}
