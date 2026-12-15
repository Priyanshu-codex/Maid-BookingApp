import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import { rowToBooking } from '@/lib/server/mappers';
import { insertNotification } from '@/lib/server/notifications';
import type { BookingStatus, PaymentStatus } from '@/lib/types';

export const dynamic = 'force-dynamic';

function canAccessBooking(userId: string, role: string, row: Record<string, unknown>): boolean {
  if (role === 'admin') return true;
  if (row.customer_id === userId) return true;
  if (row.maid_id === userId || row.maid_id === `maid-${userId}`) return true;
  return false;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const db = getDb();
  const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (!row) {
    return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
  }

  if (!canAccessBooking(authResult.user.id, authResult.user.role, row)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  return NextResponse.json({ booking: rowToBooking(row) });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const db = getDb();
  const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (!row) {
    return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
  }

  const user = authResult.user;
  if (!canAccessBooking(user.id, user.role, row)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = (await req.json()) as {
    bookingStatus?: BookingStatus;
    paymentStatus?: PaymentStatus;
  };
  if (!body.bookingStatus) {
    return NextResponse.json({ error: 'bookingStatus is required' }, { status: 400 });
  }

  const nextStatus = body.bookingStatus;
  const isAdmin = user.role === 'admin';
  const isCustomer = row.customer_id === user.id;
  const isMaid = row.maid_id === user.id || row.maid_id === `maid-${user.id}`;

  // Enforce role-based transition rules
  if (!isAdmin) {
    if (isCustomer && nextStatus !== 'cancelled') {
      return NextResponse.json({ error: 'Customers can only cancel bookings.' }, { status: 403 });
    }
    if (isMaid && !['confirmed', 'rejected', 'in_progress', 'completed'].includes(nextStatus)) {
      return NextResponse.json({ error: 'Invalid status transition for maid.' }, { status: 403 });
    }
  }

  const now = new Date().toISOString();
  let nextPaymentStatus = body.paymentStatus || (String(row.payment_status) as PaymentStatus);

  // If completed on cash-on-service, settle payment status & record cash payment transaction
  if (nextStatus === 'completed' && nextPaymentStatus !== 'paid') {
    nextPaymentStatus = 'paid';
  }

  db.prepare(
    'UPDATE bookings SET booking_status = ?, payment_status = ?, updated_at = ? WHERE id = ?'
  ).run(nextStatus, nextPaymentStatus, now, id);

  if (nextStatus === 'completed' && row.booking_status !== 'completed') {
    db.prepare(
      'UPDATE maids SET completed_bookings = COALESCE(completed_bookings, 0) + 1, updated_at = ? WHERE id = ?'
    ).run(now, String(row.maid_id));

    const existingPay = db.prepare('SELECT id FROM payments WHERE booking_id = ?').get(id);
    if (!existingPay) {
      const payId = `pay-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      db.prepare(
        `INSERT INTO payments (id, booking_id, booking_number, user_id, gateway, transaction_id, amount, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?)`
      ).run(
        payId,
        id,
        String(row.booking_number),
        String(row.customer_id),
        String(row.payment_gateway || 'cash'),
        row.transaction_id ? String(row.transaction_id) : `CASH-${row.booking_number}`,
        Number(row.total_amount),
        now
      );
    }
  }

  const maidUserId = String(row.maid_id).replace(/^maid-/, '');
  const customerId = String(row.customer_id);
  const bookingNumber = String(row.booking_number);
  const serviceName = String(row.service_name);
  const maidName = String(row.maid_name);

  if (nextStatus === 'confirmed') {
    insertNotification({
      userId: customerId,
      title: 'Booking Accepted!',
      message: `${maidName} has accepted your booking #${bookingNumber} for ${serviceName}.`,
      type: 'booking',
    });
  } else if (nextStatus === 'rejected') {
    insertNotification({
      userId: customerId,
      title: 'Booking Request Declined',
      message: `${maidName} is unavailable for booking #${bookingNumber}. Please choose another helper.`,
      type: 'booking',
    });
  } else if (nextStatus === 'in_progress') {
    insertNotification({
      userId: customerId,
      title: 'Service Started',
      message: `${maidName} has begun work on booking #${bookingNumber}.`,
      type: 'booking',
    });
  } else if (nextStatus === 'completed') {
    insertNotification({
      userId: customerId,
      title: 'Service Completed!',
      message: `Your booking #${bookingNumber} with ${maidName} is marked complete. Please share your rating!`,
      type: 'booking',
    });
  } else if (nextStatus === 'cancelled') {
    insertNotification({
      userId: maidUserId,
      title: 'Booking Cancelled',
      message: `Booking #${bookingNumber} for ${serviceName} was cancelled.`,
      type: 'booking',
    });
  }

  const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id)!;
  return NextResponse.json({ success: true, booking: rowToBooking(updated) });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  const db = getDb();
  const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (!row) {
    return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
  }

  if (authResult.user.role !== 'admin' && row.customer_id !== authResult.user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  db.prepare('DELETE FROM bookings WHERE id = ?').run(id);
  return NextResponse.json({ success: true });
}
