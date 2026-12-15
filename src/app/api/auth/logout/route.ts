import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  clearSessionCookie,
  deleteSessionByToken,
  SESSION_COOKIE_NAME,
} from '@/lib/server/auth';

export async function POST(req: Request) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    deleteSessionByToken(token);
    const res = NextResponse.json({ success: true });
    clearSessionCookie(res, req);
    return res;
  } catch {
    const res = NextResponse.json({ success: true });
    clearSessionCookie(res, req);
    return res;
  }
}
