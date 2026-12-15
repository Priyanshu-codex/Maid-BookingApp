import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth(['admin']);
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const db = getDb();
  db.prepare('DELETE FROM payments WHERE id = ?').run(id);
  return NextResponse.json({ success: true });
}
