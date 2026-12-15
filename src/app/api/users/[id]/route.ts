import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import { rowToCustomer, rowToUser } from '@/lib/server/mappers';
import { insertNotification } from '@/lib/server/notifications';
import { saveDataUrl } from '@/lib/server/uploads';
import type { ApprovalStatus, User } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  if (authResult.user.role !== 'admin' && authResult.user.id !== id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.*, c.preferred_area, c.saved_maids,
        (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = u.id) as total_bookings
       FROM users u
       LEFT JOIN customers c ON c.user_id = u.id
       WHERE u.id = ?`
    )
    .get(id);

  if (!row) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  const user = row.role === 'customer' ? rowToCustomer(row) : rowToUser(row);
  return NextResponse.json({ user });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const isAdmin = authResult.user.role === 'admin';
  const isSelf = authResult.user.id === id;

  if (!isAdmin && !isSelf) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const db = getDb();
  const existingRow = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!existingRow) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  const body = (await req.json()) as Partial<User> & {
    approvalStatus?: ApprovalStatus;
    rejectionReason?: string;
    status?: 'active' | 'suspended';
  };
  const now = new Date().toISOString();

  if (isAdmin && (body.approvalStatus || body.status || body.rejectionReason !== undefined)) {
    const nextApproval = body.approvalStatus || (existingRow.approval_status as ApprovalStatus);
    const nextStatus =
      body.status || (nextApproval === 'approved' ? 'active' : (existingRow.status as 'active' | 'suspended'));
    const nextReason =
      body.rejectionReason !== undefined ? body.rejectionReason : (existingRow.rejection_reason as string | null);

    db.prepare(
      `UPDATE users SET approval_status = ?, status = ?, rejection_reason = ?, updated_at = ? WHERE id = ?`
    ).run(nextApproval, nextStatus, nextReason ?? null, now, id);

    if (body.approvalStatus === 'approved') {
      insertNotification({
        userId: id,
        title: 'Account Approved!',
        message: 'Your account has been approved by administrator. You can now explore and book verified home services on MaidEasy!',
        type: 'account',
      });
    } else if (body.approvalStatus === 'rejected') {
      insertNotification({
        userId: id,
        title: 'Account Registration Update',
        message: nextReason
          ? `Your registration requires attention: ${nextReason}`
          : 'Your account registration could not be approved at this time.',
        type: 'account',
      });
    }
  }

  // Profile fields update (admin or self)
  if (
    body.name !== undefined ||
    body.email !== undefined ||
    body.city !== undefined ||
    body.location !== undefined ||
    body.area !== undefined ||
    body.address !== undefined ||
    body.photoUrl !== undefined
  ) {
    const nextName = body.name !== undefined ? body.name.trim() : String(existingRow.name);
    const nextEmail =
      body.email !== undefined ? body.email.trim().toLowerCase() || null : (existingRow.email as string | null);
    const nextCity =
      body.city !== undefined || body.location !== undefined
        ? (body.city || body.location || '').trim()
        : (existingRow.city as string | null);
    const nextArea = body.area !== undefined ? body.area.trim() : (existingRow.area as string | null);
    const nextAddress = body.address !== undefined ? body.address.trim() : (existingRow.address as string | null);

    let nextPhoto = body.photoUrl !== undefined ? body.photoUrl : (existingRow.photo_url as string | null);
    if (nextPhoto && nextPhoto.startsWith('data:')) {
      nextPhoto = saveDataUrl(`users/${id}/profile-photo`, nextPhoto);
    }

    db.prepare(
      `UPDATE users SET name = ?, email = ?, location = ?, city = ?, area = ?, address = ?, photo_url = ?, updated_at = ? WHERE id = ?`
    ).run(nextName, nextEmail, nextCity, nextCity, nextArea, nextAddress, nextPhoto ?? null, now, id);

    if (existingRow.role === 'customer') {
      db.prepare(
        `INSERT INTO customers (id, user_id, preferred_area, saved_maids, total_bookings, created_at, updated_at)
         VALUES (?, ?, ?, '[]', 0, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET preferred_area = excluded.preferred_area, updated_at = excluded.updated_at`
      ).run(id, id, nextArea ?? null, now, now);
    }
  }

  const updatedRow = db.prepare('SELECT * FROM users WHERE id = ?').get(id)!;
  return NextResponse.json({ success: true, user: rowToUser(updatedRow) });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  if (authResult.user.role !== 'admin' && authResult.user.id !== id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const db = getDb();
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return NextResponse.json({ success: true });
}
