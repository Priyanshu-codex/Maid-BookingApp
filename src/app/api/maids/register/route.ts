import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import {
  attachSessionCookie,
  createSession,
  getSessionUser,
  hashPassword,
  hashSensitiveId,
} from '@/lib/server/auth';
import { rowToMaid, rowToUser } from '@/lib/server/mappers';
import { insertNotification } from '@/lib/server/notifications';
import { getAppSettingsServer } from '@/lib/server/settings';
import { saveDataUrl } from '@/lib/server/uploads';
import { maskAadhaar, validateAadhaar, validateEmail, validatePhone } from '@/lib/utils';
import type { MaidRegistrationForm } from '@/lib/types';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<MaidRegistrationForm> & {
      password?: string;
      profilePhotoDataUrl?: string;
    };

    const name = (body.name || '').trim();
    const cleanPhone = (body.phone || '').replace(/\D/g, '');
    const email = body.email?.trim().toLowerCase() || undefined;
    const aadhaarDigits = (body.aadhaarNumber || '').replace(/\D/g, '');
    const selfieDataUrl = body.selfieDataUrl || '';
    const city = (body.city || body.location || 'Bhilai').trim();
    const location = (body.location || city).trim();
    const area = (body.area || '').trim();
    const services = Array.isArray(body.services) ? body.services : [];

    if (name.length < 2) {
      return NextResponse.json({ success: false, error: 'Please enter your full name.' }, { status: 400 });
    }
    if (!validatePhone(cleanPhone)) {
      return NextResponse.json({ success: false, error: 'Enter a valid 10-digit mobile number.' }, { status: 400 });
    }
    if (email && !validateEmail(email)) {
      return NextResponse.json({ success: false, error: 'Enter a valid email address.' }, { status: 400 });
    }

    const settings = getAppSettingsServer();
    if (!settings.maid.registrationEnabled) {
      return NextResponse.json(
        { success: false, error: 'Maid registrations are currently paused by administrator.' },
        { status: 403 }
      );
    }

    if (settings.maid.aadhaarRequired && !validateAadhaar(aadhaarDigits)) {
      return NextResponse.json({ success: false, error: 'Enter a valid 12-digit Aadhaar number.' }, { status: 400 });
    }
    if (settings.maid.selfieRequired && !selfieDataUrl) {
      return NextResponse.json(
        { success: false, error: 'Live camera selfie is required for identity verification.' },
        { status: 400 }
      );
    }
    if (!area) {
      return NextResponse.json({ success: false, error: 'Area / locality is required.' }, { status: 400 });
    }
    if (services.length === 0) {
      return NextResponse.json({ success: false, error: 'Select at least one service.' }, { status: 400 });
    }

    const sessionUser = await getSessionUser();
    const db = getDb();
    const now = new Date().toISOString();

    let effectiveUserId = sessionUser?.id;
    let newSession: { token: string; expiresAt: string } | null = null;

    if (!effectiveUserId) {
      const password = body.password || '';
      if (password.length < 6) {
        return NextResponse.json(
          { success: false, error: 'Please create a password (minimum 6 characters) for your account.' },
          { status: 400 }
        );
      }

      const dupPhone = db.prepare('SELECT id FROM users WHERE phone = ?').get(cleanPhone);
      if (dupPhone) {
        return NextResponse.json(
          { success: false, error: 'An account with this mobile number already exists. Please sign in first.' },
          { status: 409 }
        );
      }
      if (email) {
        const dupEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
        if (dupEmail) {
          return NextResponse.json(
            { success: false, error: 'An account with this email already exists. Please sign in first.' },
            { status: 409 }
          );
        }
      }

      effectiveUserId = `usr-${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO users (id, role, name, phone, email, password_hash, location, city, area, address, status, approval_status, profile_completed, created_at, updated_at)
         VALUES (?, 'maid', ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'under_review', 1, ?, ?)`
      ).run(
        effectiveUserId,
        name,
        cleanPhone,
        email ?? null,
        hashPassword(password),
        location,
        city,
        area,
        (body.address || '').trim(),
        now,
        now
      );

      newSession = createSession(effectiveUserId);
    }

    const maidId = effectiveUserId.startsWith('maid-') ? effectiveUserId : `maid-${effectiveUserId}`;

    // Save uploaded images to persistent local disk
    let photoUrl = body.profilePhotoDataUrl || body.profilePhotoPreview || undefined;
    if (photoUrl && photoUrl.startsWith('data:')) {
      photoUrl = saveDataUrl(`maids/${maidId}/profile-photo`, photoUrl);
    }

    let storedSelfieUrl: string | undefined = selfieDataUrl || undefined;
    if (storedSelfieUrl && storedSelfieUrl.startsWith('data:')) {
      storedSelfieUrl = saveDataUrl(`maids/${maidId}/selfie`, storedSelfieUrl);
    }

    const maskedAadhaar = aadhaarDigits ? maskAadhaar(aadhaarDigits) : '';
    const aadhaarHash = aadhaarDigits ? hashSensitiveId(aadhaarDigits) : null;
    const approvalStatus = settings.maid.approvalRequired ? 'under_review' : 'approved';
    const verificationStatus = storedSelfieUrl ? 'submitted' : 'not_submitted';
    const selfieStatus = storedSelfieUrl ? 'captured' : 'not_captured';
    const serviceAreas =
      body.serviceAreas && body.serviceAreas.length > 0 ? body.serviceAreas : [area];
    const languages = Array.isArray(body.languages) ? body.languages : [];

    const existingMaid = db.prepare('SELECT id, created_at FROM maids WHERE id = ?').get(maidId) as
      | { id: string; created_at: string }
      | undefined;

    db.prepare(
      `INSERT INTO maids (
        id, user_id, name, phone, email, gender, date_of_birth,
        profile_photo, selfie_url, aadhaar_hash, aadhaar_masked,
        verification_status, selfie_status, approval_status,
        location, city, area, address, pincode, service_areas, work_radius,
        qualification, experience, services, languages, bio,
        hourly_price, daily_price, monthly_price, availability,
        is_active, rejection_reason, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, 'available',
        1, NULL, ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        phone = excluded.phone,
        email = excluded.email,
        gender = excluded.gender,
        date_of_birth = excluded.date_of_birth,
        profile_photo = COALESCE(excluded.profile_photo, maids.profile_photo),
        selfie_url = COALESCE(excluded.selfie_url, maids.selfie_url),
        aadhaar_hash = COALESCE(excluded.aadhaar_hash, maids.aadhaar_hash),
        aadhaar_masked = CASE WHEN excluded.aadhaar_masked != '' THEN excluded.aadhaar_masked ELSE maids.aadhaar_masked END,
        verification_status = excluded.verification_status,
        selfie_status = excluded.selfie_status,
        approval_status = excluded.approval_status,
        location = excluded.location,
        city = excluded.city,
        area = excluded.area,
        address = excluded.address,
        pincode = excluded.pincode,
        service_areas = excluded.service_areas,
        work_radius = excluded.work_radius,
        qualification = excluded.qualification,
        experience = excluded.experience,
        services = excluded.services,
        languages = excluded.languages,
        bio = excluded.bio,
        hourly_price = excluded.hourly_price,
        daily_price = excluded.daily_price,
        monthly_price = excluded.monthly_price,
        rejection_reason = NULL,
        is_active = 1,
        updated_at = excluded.updated_at`
    ).run(
      maidId,
      effectiveUserId,
      name,
      cleanPhone,
      email ?? null,
      body.gender || 'female',
      body.dateOfBirth || null,
      photoUrl ?? null,
      storedSelfieUrl ?? null,
      aadhaarHash,
      maskedAadhaar,
      verificationStatus,
      selfieStatus,
      approvalStatus,
      location,
      city,
      area,
      (body.address || '').trim() || null,
      (body.pincode || '').trim() || null,
      JSON.stringify(serviceAreas),
      Number(body.workRadius || 5),
      body.qualification || null,
      Number(body.experience || 0),
      JSON.stringify(services),
      JSON.stringify(languages),
      body.bio || null,
      body.hourlyEnabled !== false && body.hourlyPrice ? Number(body.hourlyPrice) : null,
      body.dailyEnabled && body.dailyPrice ? Number(body.dailyPrice) : null,
      body.monthlyEnabled && body.monthlyPrice ? Number(body.monthlyPrice) : null,
      existingMaid?.created_at || now,
      now
    );

    db.prepare(
      `UPDATE users
       SET role = 'maid', name = ?, phone = ?, email = COALESCE(?, email), photo_url = COALESCE(?, photo_url),
           location = ?, city = ?, area = ?, address = ?, approval_status = ?, rejection_reason = NULL,
           profile_completed = 1, updated_at = ?
       WHERE id = ?`
    ).run(
      name,
      cleanPhone,
      email ?? null,
      photoUrl ?? null,
      location,
      city,
      area,
      (body.address || '').trim(),
      approvalStatus,
      now,
      effectiveUserId
    );

    insertNotification({
      userId: 'admin',
      title: 'New Maid Application',
      message: `${name} (${cleanPhone}) registered and is awaiting admin approval.`,
      type: 'maid',
      data: {
        link: `/admin/maids/${maidId}`,
        targetId: maidId,
        targetRole: 'maid',
      },
    });

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(effectiveUserId)!;
    const maidRow = db.prepare('SELECT * FROM maids WHERE id = ?').get(maidId)!;

    const res = NextResponse.json({
      success: true,
      maidId,
      userId: effectiveUserId,
      user: rowToUser(userRow),
      maid: rowToMaid(maidRow, true),
    });

    if (newSession) {
      attachSessionCookie(res, newSession.token, newSession.expiresAt, req);
    }

    return res;
  } catch (err) {
    console.error('Maid registration error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Registration failed.' },
      { status: 500 }
    );
  }
}
