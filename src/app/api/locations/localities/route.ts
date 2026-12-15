import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { getSessionUser } from '@/lib/server/auth';

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    cityName?: string;
    name?: string;
    isOperational?: boolean;
    isCustomLocality?: boolean;
  };

  const trimmedCity = (body.cityName || '').trim();
  const trimmedName = (body.name || '').trim();
  if (!trimmedCity) {
    return NextResponse.json({ success: false, error: 'City name is required.' }, { status: 400 });
  }
  if (!trimmedName) {
    return NextResponse.json({ success: false, error: 'Locality name is required.' }, { status: 400 });
  }

  const user = await getSessionUser();
  const isCustom = Boolean(body.isCustomLocality) || user?.role !== 'admin';
  if (!isCustom && user?.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }

  const db = getDb();
  const dup = db
    .prepare('SELECT id FROM locations_localities WHERE LOWER(city_name) = ? AND LOWER(name) = ?')
    .get(trimmedCity.toLowerCase(), trimmedName.toLowerCase());
  if (dup) {
    return NextResponse.json(
      { success: false, error: `Locality "${trimmedName}" already exists in ${trimmedCity}.` },
      { status: 409 }
    );
  }

  const locId = `loc-${Date.now()}`;
  const now = new Date().toISOString();
  const status = isCustom ? 'pending' : 'approved';
  const isOp = body.isOperational !== false ? 1 : 0;

  db.prepare(
    `INSERT INTO locations_localities (id, city_name, name, is_operational, is_custom_locality, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(locId, trimmedCity, trimmedName, isOp, isCustom ? 1 : 0, status, now, now);

  return NextResponse.json({ success: true, id: locId });
}
