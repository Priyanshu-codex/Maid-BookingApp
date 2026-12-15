import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import { rowToReview } from '@/lib/server/mappers';

export const dynamic = 'force-dynamic';

function recalculateMaidRating(maidId: string) {
  const db = getDb();
  const agg = db
    .prepare('SELECT COUNT(*) as total, AVG(rating) as avgRating FROM reviews WHERE maid_id = ?')
    .get(maidId) as { total: number; avgRating: number | null } | undefined;

  const totalRatings = Number(agg?.total ?? 0);
  const averageRating = totalRatings > 0 && agg?.avgRating != null ? Number(agg.avgRating.toFixed(1)) : null;

  db.prepare('UPDATE maids SET rating = ?, total_ratings = ? WHERE id = ?').run(
    averageRating,
    totalRatings,
    maidId
  );
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDb();
  const row = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
  if (!row) {
    return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  }
  return NextResponse.json({ review: rowToReview(row) });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const db = getDb();
  const row = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
  if (!row) {
    return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  }
  if (authResult.user.role !== 'admin' && row.customer_id !== authResult.user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = (await req.json()) as { rating?: number; comment?: string };
  const nextRating =
    body.rating !== undefined ? Math.min(5, Math.max(1, Math.round(Number(body.rating)))) : Number(row.rating);
  const nextComment = body.comment !== undefined ? body.comment.trim() : String(row.comment);

  db.prepare('UPDATE reviews SET rating = ?, comment = ?, updated_at = ? WHERE id = ?').run(
    nextRating,
    nextComment,
    new Date().toISOString(),
    id
  );
  recalculateMaidRating(String(row.maid_id));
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
  const row = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
  if (!row) {
    return NextResponse.json({ error: 'Review not found' }, { status: 404 });
  }
  if (authResult.user.role !== 'admin' && row.customer_id !== authResult.user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  db.prepare('DELETE FROM reviews WHERE id = ?').run(id);
  recalculateMaidRating(String(row.maid_id));
  return NextResponse.json({ success: true });
}
