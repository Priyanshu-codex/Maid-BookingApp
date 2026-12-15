import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { getSessionUser, requireAuth } from '@/lib/server/auth';
import { rowToMaid } from '@/lib/server/mappers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const isAdminQuery = req.nextUrl.searchParams.get('admin') === 'true';
  const db = getDb();

  if (isAdminQuery) {
    const authResult = await requireAuth(['admin']);
    if (authResult.error) return authResult.error;

    const statusFilter = req.nextUrl.searchParams.get('status') || 'all';
    const rows = db.prepare('SELECT * FROM maids ORDER BY created_at DESC').all();
    let list = rows.map((r) => rowToMaid(r, true));

    if (statusFilter !== 'all') {
      list = list.filter((m) => {
        if (statusFilter === 'under_review' || statusFilter === 'pending') {
          return m.approvalStatus === 'under_review' || m.approvalStatus === 'pending';
        }
        return m.approvalStatus === statusFilter;
      });
    }

    return NextResponse.json({ maids: list });
  }

  // Public / Customer listing: only approved & active maids, never expose selfieUrl
  const viewer = await getSessionUser();
  const area = req.nextUrl.searchParams.get('area');
  const gender = req.nextUrl.searchParams.get('gender');
  const service = req.nextUrl.searchParams.get('service');
  const verifiedOnly = req.nextUrl.searchParams.get('verifiedOnly') === 'true';

  const rows = db
    .prepare("SELECT * FROM maids WHERE approval_status = 'approved' AND is_active = 1 ORDER BY rating DESC, created_at DESC")
    .all();

  let list = rows.map((r) => rowToMaid(r, viewer?.role === 'admin'));

  if (area && area !== 'all') {
    const aLower = area.toLowerCase();
    list = list.filter(
      (m) =>
        m.area.toLowerCase() === aLower ||
        m.serviceAreas.some((sa) => sa.toLowerCase() === aLower)
    );
  }
  if (gender && gender !== 'all') {
    list = list.filter((m) => m.gender === gender);
  }
  if (service && service !== 'all') {
    const sLower = service.toLowerCase();
    list = list.filter((m) => m.services.some((s) => s.toLowerCase() === sLower));
  }
  if (verifiedOnly) {
    list = list.filter((m) => m.verificationStatus === 'verified');
  }

  return NextResponse.json({ maids: list });
}
