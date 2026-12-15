import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import {
  attachSessionCookie,
  createSession,
  normalizeIdentifier,
  verifyPassword,
} from '@/lib/server/auth';
import { rowToUser } from '@/lib/server/mappers';
import type { UserRole } from '@/lib/types';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      role?: UserRole;
      emailOrPhone?: string;
      password?: string;
    };

    const identifier = (body.emailOrPhone || '').trim();
    const password = body.password || '';
    if (!identifier || !password) {
      return NextResponse.json(
        { success: false, error: 'Email/mobile number and password are required.' },
        { status: 400 }
      );
    }

    const db = getDb();
    const { email, phone } = normalizeIdentifier(identifier);

    let row: Record<string, unknown> | undefined;
    if (email) {
      row = db.prepare('SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1').get(email);
    } else if (phone) {
      row = db.prepare('SELECT * FROM users WHERE phone = ? LIMIT 1').get(phone);
    }

    if (!row || !verifyPassword(password, row.password_hash as string | null)) {
      return NextResponse.json(
        { success: false, error: 'Invalid email/mobile number or password.' },
        { status: 401 }
      );
    }

    const user = rowToUser(row);

    if (user.role === 'admin') {
      return NextResponse.json(
        { success: false, error: 'Please sign in using the Administrator Login portal.' },
        { status: 403 }
      );
    }

    if (user.status === 'suspended') {
      return NextResponse.json(
        { success: false, error: 'Your account has been suspended. Please contact support.' },
        { status: 403 }
      );
    }

    if (user.role === 'maid') {
      const maidRow = db
        .prepare('SELECT approval_status, rejection_reason FROM maids WHERE user_id = ?')
        .get(user.id) as { approval_status?: string; rejection_reason?: string } | undefined;
      if (maidRow?.approval_status) {
        user.approvalStatus = maidRow.approval_status as typeof user.approvalStatus;
      }
      if (maidRow?.rejection_reason) {
        user.rejectionReason = maidRow.rejection_reason;
      }
    } else if (user.role === 'customer' && !user.approvalStatus) {
      user.approvalStatus = 'approved';
    }

    const { token, expiresAt } = createSession(user.id);
    const res = NextResponse.json({
      success: true,
      isNewUser: !user.profileCompleted,
      role: user.role,
      approvalStatus: user.approvalStatus,
      rejectionReason: user.rejectionReason,
      user,
    });
    attachSessionCookie(res, token, expiresAt, req);
    return res;
  } catch (err) {
    console.error('Login error:', err);
    return NextResponse.json(
      { success: false, error: 'Login failed. Please try again.' },
      { status: 500 }
    );
  }
}
