import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/server/auth';
import { getAppSettingsServer, saveAppSettingsServer } from '@/lib/server/settings';
import type { AppSettings } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  const settings = getAppSettingsServer();
  return NextResponse.json({ settings });
}

async function handleUpdate(req: NextRequest) {
  const authResult = await requireAuth(['admin']);
  if (authResult.error) return authResult.error;

  const body = (await req.json()) as Partial<AppSettings>;
  const settings = saveAppSettingsServer(body);
  return NextResponse.json({ success: true, settings });
}

export async function PUT(req: NextRequest) {
  return handleUpdate(req);
}

export async function PATCH(req: NextRequest) {
  return handleUpdate(req);
}
