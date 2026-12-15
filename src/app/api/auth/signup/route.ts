import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { attachSessionCookie, createSession, hashPassword } from '@/lib/server/auth';
import { rowToUser } from '@/lib/server/mappers';
import { validateEmail, validatePhone } from '@/lib/utils';
import type { User, UserRole } from '@/lib/types';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      role?: UserRole;
      name?: string;
      phone?: string;
      password?: string;
      additionalData?: Partial<User>;
    };

    const role = body.role || 'customer';
    if (role === 'admin') {
      return NextResponse.json(
        { success: false, error: 'Admin accounts cannot be created via public signup.' },
        { status: 403 }
      );
    }

    const name = (body.name || '').trim();
    const cleanPhone = (body.phone || '').replace(/\D/g, '');
    const password = body.password || '';
    const extra = body.additionalData || {};
    const email = extra.email?.trim().toLowerCase() || undefined;

    if (name.length < 2) {
      return NextResponse.json(
        { success: false, error: 'Please enter your full name (min 2 characters).' },
        { status: 400 }
      );
    }
    if (!validatePhone(cleanPhone)) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid 10-digit mobile number.' },
        { status: 400 }
      );
    }
    if (email && !validateEmail(email)) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid email address.' },
        { status: 400 }
      );
    }
    if (password.length < 6) {
      return NextResponse.json(
        { success: false, error: 'Password must be at least 6 characters.' },
        { status: 400 }
      );
    }

    const db = getDb();
    const dupPhone = db.prepare('SELECT id FROM users WHERE phone = ?').get(cleanPhone);
    if (dupPhone) {
      return NextResponse.json(
        { success: false, error: 'An account with this mobile number already exists. Please sign in.' },
        { status: 409 }
      );
    }
    if (email) {
      const dupEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
      if (dupEmail) {
        return NextResponse.json(
          { success: false, error: 'An account with this email address already exists. Please sign in.' },
          { status: 409 }
        );
      }
    }

    const city = (extra.city || extra.location || 'Bhilai').trim();
    const area = (extra.area || '').trim();
    const address = (extra.address || '').trim();

    const isComplete =
      role === 'customer'
        ? Boolean(name.length >= 2 && cleanPhone.length === 10 && area && address.length >= 5)
        : false;

    const approvalStatus = role === 'customer' ? 'approved' : 'pending';
    const userId = `usr-${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO users (id, role, name, phone, email, password_hash, location, city, area, address, status, approval_status, profile_completed, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`
      ).run(
        userId,
        role,
        name,
        cleanPhone,
        email ?? null,
        hashPassword(password),
        city,
        city,
        area,
        address,
        approvalStatus,
        isComplete ? 1 : 0,
        now,
        now
      );

      if (role === 'customer') {
        db.prepare(
          `INSERT INTO customers (id, user_id, preferred_area, saved_maids, total_bookings, created_at, updated_at)
           VALUES (?, ?, ?, '[]', 0, ?, ?)`
        ).run(userId, userId, area || null, now, now);
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId)!;
    const newUser = rowToUser(userRow);
    const { token, expiresAt } = createSession(userId);

    const res = NextResponse.json({
      success: true,
      isNewUser: !isComplete,
      role: newUser.role,
      approvalStatus: newUser.approvalStatus,
      user: newUser,
    });
    attachSessionCookie(res, token, expiresAt, req);
    return res;
  } catch (err) {
    console.error('Signup error:', err);
    return NextResponse.json(
      { success: false, error: 'Sign up failed. Please try again.' },
      { status: 500 }
    );
  }
}
