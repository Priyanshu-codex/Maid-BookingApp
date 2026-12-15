import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import type { LocalityConfig } from '@/lib/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth(['admin']);
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const body = (await req.json()) as Partial<LocalityConfig>;
  const db = getDb();

  const existing = db.prepare('SELECT * FROM locations_localities WHERE id = ?').get(id);
  if (!existing) {
    return NextResponse.json({ success: false, error: 'Locality not found' }, { status: 404 });
  }

  const nextName = body.name !== undefined ? body.name.trim() : String(existing.name);
  const nextCity = body.cityName !== undefined ? body.cityName.trim() : String(existing.city_name);
  const nextOp =
    body.isOperational !== undefined ? (body.isOperational ? 1 : 0) : Number(existing.is_operational);
  const nextStatus = body.status !== undefined ? body.status : String(existing.status || 'approved');
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE locations_localities SET name = ?, city_name = ?, is_operational = ?, status = ?, updated_at = ? WHERE id = ?`
  ).run(nextName, nextCity, nextOp, nextStatus, now, id);

  return NextResponse.json({ success: true });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth(['admin']);
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const db = getDb();
  db.prepare('DELETE FROM locations_localities WHERE id = ?').run(id);
  return NextResponse.json({ success: true });
}
