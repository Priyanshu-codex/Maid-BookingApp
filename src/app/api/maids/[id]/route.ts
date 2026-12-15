import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { getSessionUser, requireAuth } from '@/lib/server/auth';
import { rowToMaid } from '@/lib/server/mappers';
import { insertNotification } from '@/lib/server/notifications';
import type { ApprovalStatus, Maid } from '@/lib/types';

export const dynamic = 'force-dynamic';

function findMaidRow(idOrUserId: string): Record<string, unknown> | undefined {
  const db = getDb();
  const stripped = idOrUserId.replace(/^maid-/, '');
  const prefixed = idOrUserId.startsWith('maid-') ? idOrUserId : `maid-${idOrUserId}`;
  return db
    .prepare('SELECT * FROM maids WHERE id = ? OR id = ? OR user_id = ? LIMIT 1')
    .get(idOrUserId, prefixed, stripped);
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const row = findMaidRow(id);
  if (!row) {
    return NextResponse.json({ error: 'Maid not found' }, { status: 404 });
  }

  const viewer = await getSessionUser();
  const isAdmin = viewer?.role === 'admin';
  const isOwner = viewer?.id === String(row.user_id);

  // Unapproved maids are only visible to themselves or admins
  if (row.approval_status !== 'approved' && !isAdmin && !isOwner) {
    return NextResponse.json({ error: 'Maid not found' }, { status: 404 });
  }

  if (req.nextUrl.searchParams.get('trackView') === '1' && !isOwner && !isAdmin) {
    const db = getDb();
    db.prepare('UPDATE maids SET profile_views = COALESCE(profile_views, 0) + 1 WHERE id = ?').run(
      String(row.id)
    );
  }

  return NextResponse.json({ maid: rowToMaid(row, isAdmin || isOwner) });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const existing = findMaidRow(id);
  if (!existing) {
    return NextResponse.json({ error: 'Maid not found' }, { status: 404 });
  }

  const isAdmin = authResult.user.role === 'admin';
  const isOwner = authResult.user.id === String(existing.user_id);
  if (!isAdmin && !isOwner) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = (await req.json()) as Partial<Maid> & {
    approvalStatus?: ApprovalStatus;
    reason?: string;
  };
  const db = getDb();
  const maidId = String(existing.id);
  const targetUserId = String(existing.user_id);
  const now = new Date().toISOString();

  // Admin approval / moderation update
  if (isAdmin && body.approvalStatus) {
    const approvalStatus = body.approvalStatus;
    const reason = body.reason || body.rejectionReason;
    let verificationStatus = String(existing.verification_status);
    let selfieStatus = String(existing.selfie_status);
    let isActive = Number(existing.is_active);

    if (approvalStatus === 'approved') {
      verificationStatus = 'verified';
      selfieStatus = 'verified';
      isActive = 1;
    } else if (approvalStatus === 'suspended' || approvalStatus === 'rejected') {
      if (approvalStatus === 'rejected') {
        verificationStatus = 'failed';
      }
      isActive = 0;
    }

    db.prepare(
      `UPDATE maids
       SET approval_status = ?, rejection_reason = ?, verification_status = ?, selfie_status = ?, is_active = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      approvalStatus,
      reason ?? (existing.rejection_reason as string | null) ?? null,
      verificationStatus,
      selfieStatus,
      isActive,
      now,
      maidId
    );

    db.prepare(
      `UPDATE users SET approval_status = ?, rejection_reason = ?, updated_at = ? WHERE id = ?`
    ).run(approvalStatus, reason ?? null, now, targetUserId);

    if (approvalStatus === 'approved') {
      insertNotification({
        userId: targetUserId,
        title: 'Profile Approved!',
        message: 'Your maid partner application has been approved. You are now live and discoverable for customer bookings!',
        type: 'maid',
      });
    } else if (approvalStatus === 'rejected') {
      insertNotification({
        userId: targetUserId,
        title: 'Application Update',
        message: reason
          ? `Your application requires revision: ${reason}`
          : 'Your partner application could not be approved at this time.',
        type: 'maid',
      });
    } else if (approvalStatus === 'suspended') {
      insertNotification({
        userId: targetUserId,
        title: 'Account Suspended',
        message: reason || 'Your maid partner account has been suspended by administrator.',
        type: 'maid',
      });
    }
  }

  // Profile fields update (owner or admin)
  const fields: string[] = [];
  const params: (string | number | null)[] = [];

  if (body.availability !== undefined) {
    fields.push('availability = ?');
    params.push(body.availability);
  }
  if (body.bio !== undefined) {
    fields.push('bio = ?');
    params.push(body.bio);
  }
  if (body.hourlyPrice !== undefined) {
    fields.push('hourly_price = ?');
    params.push(body.hourlyPrice);
  }
  if (body.dailyPrice !== undefined) {
    fields.push('daily_price = ?');
    params.push(body.dailyPrice);
  }
  if (body.monthlyPrice !== undefined) {
    fields.push('monthly_price = ?');
    params.push(body.monthlyPrice);
  }
  if (body.services !== undefined) {
    fields.push('services = ?');
    params.push(JSON.stringify(body.services));
  }
  if (body.serviceAreas !== undefined) {
    fields.push('service_areas = ?');
    params.push(JSON.stringify(body.serviceAreas));
  }
  if (body.workRadius !== undefined) {
    fields.push('work_radius = ?');
    params.push(body.workRadius);
  }
  if (body.languages !== undefined) {
    fields.push('languages = ?');
    params.push(JSON.stringify(body.languages));
  }
  if (body.address !== undefined) {
    fields.push('address = ?');
    params.push(body.address);
  }
  if (body.area !== undefined) {
    fields.push('area = ?');
    params.push(body.area);
  }
  if (body.city !== undefined) {
    fields.push('city = ?');
    params.push(body.city);
  }
  if (isAdmin && body.adminNotes !== undefined) {
    fields.push('admin_notes = ?');
    params.push(body.adminNotes);
  }

  if (fields.length > 0) {
    fields.push('updated_at = ?');
    params.push(now, maidId);
    db.prepare(`UPDATE maids SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  }

  const updated = db.prepare('SELECT * FROM maids WHERE id = ?').get(maidId)!;
  return NextResponse.json({ success: true, maid: rowToMaid(updated, true) });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const existing = findMaidRow(id);
  if (!existing) {
    return NextResponse.json({ error: 'Maid not found' }, { status: 404 });
  }

  if (authResult.user.role !== 'admin' && authResult.user.id !== String(existing.user_id)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const db = getDb();
  db.prepare('DELETE FROM maids WHERE id = ?').run(String(existing.id));
  return NextResponse.json({ success: true });
}
