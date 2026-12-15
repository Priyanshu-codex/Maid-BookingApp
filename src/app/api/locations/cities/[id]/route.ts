import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import type { CityConfig } from '@/lib/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth(['admin']);
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const body = (await req.json()) as Partial<CityConfig>;
  const db = getDb();

  const existing = db.prepare('SELECT * FROM locations_cities WHERE id = ?').get(id);
  if (!existing) {
    return NextResponse.json({ success: false, error: 'City not found' }, { status: 404 });
  }

  const nextName = body.name !== undefined ? body.name.trim() : String(existing.name);
  const nextState = body.state !== undefined ? body.state.trim() : String(existing.state);
  const nextOp =
    body.isOperational !== undefined ? (body.isOperational ? 1 : 0) : Number(existing.is_operational);
  const now = new Date().toISOString();

  db.prepare(
    'UPDATE locations_cities SET name = ?, state = ?, is_operational = ?, updated_at = ? WHERE id = ?'
  ).run(nextName, nextState, nextOp, now, id);

  if (nextName !== String(existing.name)) {
    db.prepare('UPDATE locations_localities SET city_name = ?, updated_at = ? WHERE city_name = ?').run(
      nextName,
      now,
      String(existing.name)
    );
  }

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
  const existing = db.prepare('SELECT name FROM locations_cities WHERE id = ?').get(id) as
    | { name: string }
    | undefined;

  if (existing) {
    db.prepare('DELETE FROM locations_localities WHERE city_name = ?').run(existing.name);
  }
  db.prepare('DELETE FROM locations_cities WHERE id = ?').run(id);

  return NextResponse.json({ success: true });
}
