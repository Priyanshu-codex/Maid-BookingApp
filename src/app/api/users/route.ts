import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import { rowToCustomer } from '@/lib/server/mappers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const authResult = await requireAuth(['admin']);
  if (authResult.error) return authResult.error;

  const statusFilter = req.nextUrl.searchParams.get('status') || 'all';
  const db = getDb();

  const rows = db
    .prepare(
      `SELECT u.*, c.preferred_area, c.saved_maids,
        (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = u.id) as total_bookings
       FROM users u
       LEFT JOIN customers c ON c.user_id = u.id
       WHERE u.role = 'customer'
       ORDER BY u.created_at DESC`
    )
    .all();

  let list = rows.map((r) => {
    const cust = rowToCustomer(r);
    if (!cust.approvalStatus) {
      cust.approvalStatus = cust.status === 'active' ? 'approved' : 'pending';
    }
    return cust;
  });

  if (statusFilter !== 'all') {
    list = list.filter((c) => {
      if (statusFilter === 'pending') {
        return c.approvalStatus === 'pending' || c.approvalStatus === 'under_review';
      }
      return c.approvalStatus === statusFilter;
    });
  }

  return NextResponse.json({ customers: list });
}
