import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import { rowToNotification } from '@/lib/server/mappers';
import { insertNotification } from '@/lib/server/notifications';
import type { Notification } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const user = authResult.user;
  const db = getDb();

  const rows =
    user.role === 'admin'
      ? db
          .prepare("SELECT * FROM notifications WHERE user_id IN (?, 'admin') ORDER BY created_at DESC")
          .all(user.id)
      : db
          .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC')
          .all(user.id);

  return NextResponse.json({ notifications: rows.map(rowToNotification) });
}

export async function POST(req: NextRequest) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const body = (await req.json()) as {
    action?: 'broadcast';
    target?: 'all' | 'customers' | 'maids';
    userId?: string;
    title?: string;
    message?: string;
    type?: Notification['type'];
    data?: Record<string, string>;
  };

  if (body.action === 'broadcast') {
    if (authResult.user.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const target = body.target || 'all';
    const title = (body.title || '').trim();
    const message = (body.message || '').trim();
    if (!title || !message) {
      return NextResponse.json({ success: false, count: 0, error: 'Title and message are required.' }, { status: 400 });
    }

    const db = getDb();
    const userIds = new Set<string>();
    if (target === 'all' || target === 'customers') {
      const rows = db.prepare("SELECT id FROM users WHERE role = 'customer'").all();
      rows.forEach((r) => userIds.add(String(r.id)));
    }
    if (target === 'all' || target === 'maids') {
      const rows = db.prepare("SELECT user_id FROM maids").all();
      rows.forEach((r) => userIds.add(String(r.user_id)));
      const maidUsers = db.prepare("SELECT id FROM users WHERE role = 'maid'").all();
      maidUsers.forEach((r) => userIds.add(String(r.id)));
    }

    db.exec('BEGIN;');
    try {
      userIds.forEach((uid) => {
        insertNotification({
          userId: uid,
          title,
          message,
          type: body.type || 'system',
        });
      });
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    return NextResponse.json({ success: true, count: userIds.size });
  }

  const targetUserId = body.userId || authResult.user.id;
  if (!body.title || !body.message) {
    return NextResponse.json({ error: 'Title and message are required' }, { status: 400 });
  }

  const notif = insertNotification({
    userId: targetUserId,
    title: body.title,
    message: body.message,
    type: body.type || 'system',
    data: body.data,
  });

  return NextResponse.json({ success: true, notification: notif });
}
