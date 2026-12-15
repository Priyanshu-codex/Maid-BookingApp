import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import { rowToUser } from '@/lib/server/mappers';
import { saveDataUrl } from '@/lib/server/uploads';
import type { User, UserRole } from '@/lib/types';

export async function POST(req: NextRequest) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;
  const sessionUser = authResult.user;

  try {
    const body = (await req.json()) as Partial<User>;
    const trimmedName = (body.name || sessionUser.name || '').trim();
    if (trimmedName.length < 2 || trimmedName.startsWith('User ') || trimmedName === 'Google User') {
      return NextResponse.json(
        { success: false, error: 'Please provide a valid full name (at least 2 characters).' },
        { status: 400 }
      );
    }

    const cleanPhone = (body.phone || sessionUser.phone || '').replace(/\D/g, '');
    if (cleanPhone.length !== 10) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid 10-digit mobile number.' },
        { status: 400 }
      );
    }

    const resolvedCity = (body.city || body.location || sessionUser.city || '').trim();
    if (!resolvedCity) {
      return NextResponse.json({ success: false, error: 'City is required.' }, { status: 400 });
    }

    const resolvedArea = (body.area || sessionUser.area || '').trim();
    if (!resolvedArea) {
      return NextResponse.json(
        { success: false, error: 'Area / locality is required.' },
        { status: 400 }
      );
    }

    const resolvedRole: UserRole =
      sessionUser.role === 'maid' || body.role === 'maid' ? 'maid' : 'customer';

    const trimmedAddress = (body.address || sessionUser.address || '').trim();
    if (resolvedRole === 'customer' && trimmedAddress.length < 5) {
      return NextResponse.json(
        { success: false, error: 'Street / house address is required (at least 5 characters).' },
        { status: 400 }
      );
    }

    let photoUrl = body.photoUrl || sessionUser.photoUrl;
    if (photoUrl && photoUrl.startsWith('data:')) {
      photoUrl = saveDataUrl(`users/${sessionUser.id}/profile-photo`, photoUrl);
    }

    const db = getDb();
    const now = new Date().toISOString();
    const approvalStatus =
      resolvedRole === 'customer'
        ? 'approved'
        : sessionUser.approvalStatus === 'approved'
        ? 'approved'
        : 'pending';

    db.prepare(
      `UPDATE users
       SET role = ?, name = ?, phone = ?, email = ?, photo_url = ?, location = ?, city = ?, area = ?, address = ?, approval_status = ?, profile_completed = 1, updated_at = ?
       WHERE id = ?`
    ).run(
      resolvedRole,
      trimmedName,
      cleanPhone,
      (body.email || sessionUser.email || '').trim().toLowerCase() || null,
      photoUrl ?? null,
      resolvedCity,
      resolvedCity,
      resolvedArea,
      trimmedAddress,
      approvalStatus,
      now,
      sessionUser.id
    );

    if (resolvedRole === 'customer') {
      db.prepare(
        `INSERT INTO customers (id, user_id, preferred_area, saved_maids, total_bookings, created_at, updated_at)
         VALUES (?, ?, ?, '[]', 0, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET preferred_area = excluded.preferred_area, updated_at = excluded.updated_at`
      ).run(sessionUser.id, sessionUser.id, resolvedArea, now, now);
    }

    const updatedRow = db.prepare('SELECT * FROM users WHERE id = ?').get(sessionUser.id)!;
    const fullUser = rowToUser(updatedRow);
    return NextResponse.json({ success: true, user: fullUser });
  } catch (err) {
    console.error('Complete profile error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to save profile.' },
      { status: 500 }
    );
  }
}
