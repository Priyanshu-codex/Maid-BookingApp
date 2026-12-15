import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import { rowToReview } from '@/lib/server/mappers';

export const dynamic = 'force-dynamic';

function resolveMaidCanonicalId(idOrUserId: string): string {
  const db = getDb();
  const stripped = idOrUserId.replace(/^maid-/, '');
  const prefixed = idOrUserId.startsWith('maid-') ? idOrUserId : `maid-${idOrUserId}`;
  const row = db
    .prepare('SELECT id FROM maids WHERE id = ? OR id = ? OR user_id = ? LIMIT 1')
    .get(idOrUserId, prefixed, stripped) as { id: string } | undefined;
  return row?.id || idOrUserId;
}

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

export async function GET(req: NextRequest) {
  const maidIdParam = req.nextUrl.searchParams.get('maidId');
  if (!maidIdParam) {
    return NextResponse.json({ reviews: [] });
  }

  const db = getDb();
  const canonicalId = resolveMaidCanonicalId(maidIdParam);
  const rows = db
    .prepare('SELECT * FROM reviews WHERE maid_id IN (?, ?) ORDER BY created_at DESC')
    .all(maidIdParam, canonicalId);

  return NextResponse.json({ reviews: rows.map(rowToReview) });
}

export async function POST(req: NextRequest) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const body = (await req.json()) as {
    maidId?: string;
    bookingId?: string;
    rating?: number;
    comment?: string;
  };

  if (!body.maidId || !body.comment?.trim()) {
    return NextResponse.json(
      { success: false, error: 'Maid ID and review comment are required.' },
      { status: 400 }
    );
  }

  const rating = Math.min(5, Math.max(1, Math.round(Number(body.rating || 5))));
  const canonicalMaidId = resolveMaidCanonicalId(body.maidId);
  const reviewId = `rev-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const now = new Date().toISOString();

  const db = getDb();
  db.prepare(
    `INSERT INTO reviews (id, maid_id, customer_id, customer_name, booking_id, rating, comment, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    reviewId,
    canonicalMaidId,
    authResult.user.id,
    authResult.user.name || 'Verified Customer',
    body.bookingId ?? null,
    rating,
    body.comment.trim(),
    now,
    now
  );

  recalculateMaidRating(canonicalMaidId);
  const row = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId)!;
  return NextResponse.json({ success: true, reviewId, review: rowToReview(row) });
}
