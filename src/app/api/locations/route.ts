import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { rowToCity, rowToLocality } from '@/lib/server/mappers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const operationalOnly = req.nextUrl.searchParams.get('operationalOnly') === '1';
  const city = req.nextUrl.searchParams.get('city');
  const db = getDb();

  const cityRows = operationalOnly
    ? db.prepare('SELECT * FROM locations_cities WHERE is_operational = 1 ORDER BY name ASC').all()
    : db.prepare('SELECT * FROM locations_cities ORDER BY name ASC').all();

  let locRows: Record<string, unknown>[];
  if (city && operationalOnly) {
    locRows = db
      .prepare('SELECT * FROM locations_localities WHERE city_name = ? AND is_operational = 1 ORDER BY name ASC')
      .all(city);
  } else if (city) {
    locRows = db
      .prepare('SELECT * FROM locations_localities WHERE city_name = ? ORDER BY name ASC')
      .all(city);
  } else if (operationalOnly) {
    locRows = db
      .prepare('SELECT * FROM locations_localities WHERE is_operational = 1 ORDER BY name ASC')
      .all();
  } else {
    locRows = db.prepare('SELECT * FROM locations_localities ORDER BY name ASC').all();
  }

  return NextResponse.json({
    cities: cityRows.map(rowToCity),
    localities: locRows.map(rowToLocality),
  });
}
