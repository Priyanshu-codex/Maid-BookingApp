import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';

export async function POST(req: NextRequest) {
  const authResult = await requireAuth(['admin']);
  if (authResult.error) return authResult.error;

  const body = (await req.json()) as {
    name?: string;
    state?: string;
    isOperational?: boolean;
  };
  const trimmedName = (body.name || '').trim();
  if (!trimmedName) {
    return NextResponse.json({ success: false, error: 'City name is required.' }, { status: 400 });
  }

  const db = getDb();
  const existing = db
    .prepare('SELECT id FROM locations_cities WHERE LOWER(name) = ?')
    .get(trimmedName.toLowerCase());
  if (existing) {
    return NextResponse.json(
      { success: false, error: `City "${trimmedName}" already exists.` },
      { status: 409 }
    );
  }

  const cityId = `city-${Date.now()}`;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO locations_cities (id, name, state, is_operational, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    cityId,
    trimmedName,
    (body.state || 'Chhattisgarh').trim(),
    body.isOperational !== false ? 1 : 0,
    now,
    now
  );

  return NextResponse.json({ success: true, id: cityId });
}
