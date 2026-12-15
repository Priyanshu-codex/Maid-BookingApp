import { NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';

export async function POST() {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const db = getDb();
  if (authResult.user.role === 'admin') {
    db.prepare("UPDATE notifications SET read = 1 WHERE user_id IN (?, 'admin')").run(authResult.user.id);
  } else {
    db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(authResult.user.id);
  }

  return NextResponse.json({ success: true });
}
