import { NextResponse } from 'next/server';
import { getAppSettingsServer } from '@/lib/server/settings';

export const dynamic = 'force-dynamic';

export async function GET() {
  const settings = getAppSettingsServer();
  return NextResponse.json({
    razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
    phonePeConfigured: Boolean(process.env.PHONEPE_MERCHANT_ID && process.env.PHONEPE_SALT_KEY),
    razorpayEnabled: settings.payment.razorpayEnabled,
    phonePeEnabled: settings.payment.phonePeEnabled,
    cashEnabled: true,
  });
}
