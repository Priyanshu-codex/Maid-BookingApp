import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';

export const dynamic = 'force-dynamic';

const ACTIVE = ['pending', 'awaiting_maid', 'confirmed', 'paid', 'in_progress'];

export async function GET(req: NextRequest) {
  const maidId = req.nextUrl.searchParams.get('maidId') || '';
  const date = req.nextUrl.searchParams.get('date') || '';
  const time = req.nextUrl.searchParams.get('time') || '';

  if (!maidId || !date) {
    return NextResponse.json({ conflict: false });
  }

  const db = getDb();
  const stripped = maidId.replace(/^maid-/, '');
  const prefixed = maidId.startsWith('maid-') ? maidId : `maid-${maidId}`;
  const placeholders = ACTIVE.map(() => '?').join(',');

  const row = time
    ? db
        .prepare(
          `SELECT id FROM bookings WHERE maid_id IN (?, ?) AND date = ? AND time = ? AND booking_status IN (${placeholders}) LIMIT 1`
        )
        .get(stripped, prefixed, date, time, ...ACTIVE)
    : db
        .prepare(
          `SELECT id FROM bookings WHERE maid_id IN (?, ?) AND date = ? AND booking_status IN (${placeholders}) LIMIT 1`
        )
        .get(stripped, prefixed, date, ...ACTIVE);

  return NextResponse.json({ conflict: Boolean(row) });
}
