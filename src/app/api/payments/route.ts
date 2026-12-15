import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import { rowToPayment } from '@/lib/server/mappers';
import type { PaymentGateway, PaymentStatus } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  const authResult = await requireAuth(['admin']);
  if (authResult.error) return authResult.error;

  const db = getDb();
  const rows = db.prepare('SELECT * FROM payments ORDER BY created_at DESC').all();
  return NextResponse.json({ payments: rows.map(rowToPayment) });
}

export async function POST(req: NextRequest) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const body = (await req.json()) as {
    bookingId: string;
    bookingNumber: string;
    gateway: PaymentGateway;
    transactionId?: string;
    amount: number;
    status: PaymentStatus;
  };

  if (!body.bookingId || !body.bookingNumber || !body.gateway) {
    return NextResponse.json({ success: false, error: 'Missing payment fields' }, { status: 400 });
  }

  const db = getDb();
  const paymentId = `pay-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO payments (id, booking_id, booking_number, user_id, gateway, transaction_id, amount, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    paymentId,
    body.bookingId,
    body.bookingNumber,
    authResult.user.id,
    body.gateway,
    body.transactionId ?? null,
    Number(body.amount || 0),
    body.status || 'pending',
    createdAt
  );

  return NextResponse.json({ success: true, paymentId });
}
