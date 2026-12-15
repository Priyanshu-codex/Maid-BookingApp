import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { requireAuth } from '@/lib/server/auth';
import { rowToBooking } from '@/lib/server/mappers';
import { insertNotification } from '@/lib/server/notifications';
import { getAppSettingsServer } from '@/lib/server/settings';
import { generateBookingNumber } from '@/lib/utils';
import type { PaymentGateway, PricingType } from '@/lib/types';

export const dynamic = 'force-dynamic';

const ACTIVE_BOOKING_STATUSES = ['pending', 'awaiting_maid', 'confirmed', 'paid', 'in_progress'];

export async function GET(req: NextRequest) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const user = authResult.user;
  const scope = req.nextUrl.searchParams.get('scope');
  const db = getDb();

  if (scope === 'admin') {
    if (user.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const rows = db.prepare('SELECT * FROM bookings ORDER BY created_at DESC').all();
    return NextResponse.json({ bookings: rows.map(rowToBooking) });
  }

  if (user.role === 'maid' || scope === 'maid') {
    const requestedMaidId = req.nextUrl.searchParams.get('maidId') || user.id;
    const stripped = requestedMaidId.replace(/^maid-/, '');
    const prefixed = requestedMaidId.startsWith('maid-') ? requestedMaidId : `maid-${requestedMaidId}`;
    if (user.role !== 'admin' && stripped !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const rows = db
      .prepare('SELECT * FROM bookings WHERE maid_id IN (?, ?) ORDER BY created_at DESC')
      .all(stripped, prefixed);
    return NextResponse.json({ bookings: rows.map(rowToBooking) });
  }

  if (user.role === 'admin') {
    const customerId = req.nextUrl.searchParams.get('customerId');
    if (customerId) {
      const rows = db
        .prepare('SELECT * FROM bookings WHERE customer_id = ? ORDER BY created_at DESC')
        .all(customerId);
      return NextResponse.json({ bookings: rows.map(rowToBooking) });
    }
    const rows = db.prepare('SELECT * FROM bookings ORDER BY created_at DESC').all();
    return NextResponse.json({ bookings: rows.map(rowToBooking) });
  }

  const rows = db
    .prepare('SELECT * FROM bookings WHERE customer_id = ? ORDER BY created_at DESC')
    .all(user.id);
  return NextResponse.json({ bookings: rows.map(rowToBooking) });
}

export async function POST(req: NextRequest) {
  const authResult = await requireAuth(['customer', 'admin']);
  if (authResult.error) return authResult.error;

  try {
    const body = (await req.json()) as {
      maidId?: string;
      serviceId?: string;
      serviceName?: string;
      date?: string;
      time?: string;
      duration?: number;
      pricingType?: PricingType;
      customerAddress?: string;
      customerArea?: string;
      notes?: string;
      paymentGateway?: PaymentGateway;
      transactionId?: string;
    };

    const maidIdInput = (body.maidId || '').trim();
    const date = (body.date || '').trim();
    const time = body.time?.trim() || null;
    const customerAddress = (body.customerAddress || authResult.user.address || '').trim();
    const customerArea = (body.customerArea || authResult.user.area || '').trim();
    const serviceName = (body.serviceName || '').trim();
    const pricingType: PricingType =
      body.pricingType === 'daily' || body.pricingType === 'monthly' ? body.pricingType : 'hourly';
    const duration = Math.max(1, Number(body.duration || 1));
    const paymentGateway: PaymentGateway = body.paymentGateway || 'cash';

    if (!maidIdInput || !date || !serviceName || !customerAddress || !customerArea) {
      return NextResponse.json(
        { success: false, error: 'Missing required booking details.' },
        { status: 400 }
      );
    }

    // Verify payment gateway configuration honestly (never simulate unconfigured online gateways)
    if (paymentGateway === 'razorpay') {
      const configured = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
      if (!configured) {
        return NextResponse.json(
          {
            success: false,
            error: 'Razorpay credentials are not configured. Please choose Cash on Service to place your booking.',
          },
          { status: 400 }
        );
      }
    } else if (paymentGateway === 'phonepe') {
      const configured = Boolean(process.env.PHONEPE_MERCHANT_ID && process.env.PHONEPE_SALT_KEY);
      if (!configured) {
        return NextResponse.json(
          {
            success: false,
            error: 'PhonePe credentials are not configured. Please choose Cash on Service to place your booking.',
          },
          { status: 400 }
        );
      }
    }

    const db = getDb();
    const stripped = maidIdInput.replace(/^maid-/, '');
    const prefixed = maidIdInput.startsWith('maid-') ? maidIdInput : `maid-${maidIdInput}`;
    const maidRow = db
      .prepare('SELECT * FROM maids WHERE id = ? OR id = ? OR user_id = ? LIMIT 1')
      .get(maidIdInput, prefixed, stripped);

    if (!maidRow) {
      return NextResponse.json({ success: false, error: 'Selected maid not found.' }, { status: 404 });
    }
    if (maidRow.approval_status !== 'approved' || !maidRow.is_active) {
      return NextResponse.json(
        { success: false, error: 'This maid profile is not currently active for bookings.' },
        { status: 400 }
      );
    }
    if (maidRow.availability === 'unavailable') {
      return NextResponse.json(
        { success: false, error: 'This maid is currently unavailable.' },
        { status: 400 }
      );
    }

    const canonicalMaidId = String(maidRow.id);
    const maidUserId = String(maidRow.user_id);

    // Duplicate booking conflict check
    const conflictPlaceholders = ACTIVE_BOOKING_STATUSES.map(() => '?').join(',');
    const conflictQuery = time
      ? `SELECT id FROM bookings WHERE maid_id IN (?, ?) AND date = ? AND time = ? AND booking_status IN (${conflictPlaceholders}) LIMIT 1`
      : `SELECT id FROM bookings WHERE maid_id IN (?, ?) AND date = ? AND booking_status IN (${conflictPlaceholders}) LIMIT 1`;

    const conflictParams = time
      ? [canonicalMaidId, maidUserId, date, time, ...ACTIVE_BOOKING_STATUSES]
      : [canonicalMaidId, maidUserId, date, ...ACTIVE_BOOKING_STATUSES];

    const conflict = db.prepare(conflictQuery).get(...conflictParams);
    if (conflict) {
      return NextResponse.json(
        {
          success: false,
          error: 'The selected maid is already booked for this date and time slot. Please choose another slot.',
        },
        { status: 409 }
      );
    }

    // Server-side price computation
    const settings = getAppSettingsServer();
    const unitRate =
      pricingType === 'monthly'
        ? Number(maidRow.monthly_price || 18000)
        : pricingType === 'daily'
        ? Number(maidRow.daily_price || 800)
        : Number(maidRow.hourly_price || 150);

    const serviceAmount = pricingType === 'monthly' ? unitRate : unitRate * duration;
    const platformFeePercent = settings.pricing.platformFeePercent ?? 5;
    const taxPercent = settings.pricing.taxPercent ?? 0;
    const platformFee = Math.round(serviceAmount * (platformFeePercent / 100));
    const tax = Math.round(serviceAmount * (taxPercent / 100));
    const discount = 0;
    const totalAmount = serviceAmount + platformFee + tax - discount;

    const bookingId = `bk-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const bookingNumber = generateBookingNumber();
    const now = new Date().toISOString();

    const isOnlinePaid = paymentGateway !== 'cash' && Boolean(body.transactionId);
    const paymentStatus = isOnlinePaid ? 'paid' : 'unpaid';
    const bookingStatus = isOnlinePaid ? 'confirmed' : 'awaiting_maid';

    db.exec('BEGIN;');
    try {
      db.prepare(
        `INSERT INTO bookings (
          id, booking_number, customer_id, customer_name, customer_phone,
          maid_id, maid_name, maid_photo, service_id, service_name,
          date, time, duration, pricing_type,
          service_amount, platform_fee, tax, discount, total_amount,
          payment_status, payment_gateway, transaction_id, booking_status,
          customer_address, customer_area, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        bookingId,
        bookingNumber,
        authResult.user.id,
        authResult.user.name,
        authResult.user.phone || null,
        canonicalMaidId,
        String(maidRow.name),
        maidRow.profile_photo ? String(maidRow.profile_photo) : null,
        body.serviceId || serviceName.toLowerCase().replace(/\s+/g, '_'),
        serviceName,
        date,
        time,
        duration,
        pricingType,
        serviceAmount,
        platformFee,
        tax,
        discount,
        totalAmount,
        paymentStatus,
        paymentGateway,
        body.transactionId ?? null,
        bookingStatus,
        customerAddress,
        customerArea,
        body.notes ?? null,
        now,
        now
      );

      db.prepare('UPDATE maids SET total_bookings = COALESCE(total_bookings, 0) + 1, updated_at = ? WHERE id = ?').run(
        now,
        canonicalMaidId
      );
      db.prepare('UPDATE customers SET total_bookings = COALESCE(total_bookings, 0) + 1, updated_at = ? WHERE user_id = ?').run(
        now,
        authResult.user.id
      );

      if (isOnlinePaid) {
        const payId = `pay-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        db.prepare(
          `INSERT INTO payments (id, booking_id, booking_number, user_id, gateway, transaction_id, amount, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?)`
        ).run(
          payId,
          bookingId,
          bookingNumber,
          authResult.user.id,
          paymentGateway,
          body.transactionId ?? null,
          totalAmount,
          now
        );
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    insertNotification({
      userId: authResult.user.id,
      title: isOnlinePaid ? 'Booking Confirmed!' : 'Booking Request Sent!',
      message: `Your booking #${bookingNumber} for ${serviceName} on ${date} with ${maidRow.name} has been placed.`,
      type: 'booking',
    });

    insertNotification({
      userId: maidUserId,
      title: 'New Booking Request',
      message: `New booking request #${bookingNumber} from ${authResult.user.name} for ${serviceName} on ${date}.`,
      type: 'booking',
    });

    const createdRow = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId)!;
    return NextResponse.json({
      success: true,
      bookingId,
      bookingNumber,
      booking: rowToBooking(createdRow),
    });
  } catch (err) {
    console.error('Create booking error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to create booking. Please try again.' },
      { status: 500 }
    );
  }
}
