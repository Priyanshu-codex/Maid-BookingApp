import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';

export async function PATCH(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const db = getDb();
  const row = db.prepare('SELECT user_id FROM notifications WHERE id = ?').get(id) as
    | { user_id: string }
    | undefined;
  if (!row) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const isAdmin = authResult.user.role === 'admin';
  if (!isAdmin && row.user_id !== authResult.user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(id);
  return NextResponse.json({ success: true });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const db = getDb();
  const row = db.prepare('SELECT user_id FROM notifications WHERE id = ?').get(id) as
    | { user_id: string }
    | undefined;
  if (!row) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const isAdmin = authResult.user.role === 'admin';
  if (!isAdmin && row.user_id !== authResult.user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  db.prepare('DELETE FROM notifications WHERE id = ?').run(id);
  return NextResponse.json({ success: true });
}
