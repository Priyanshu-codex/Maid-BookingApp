import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { DEFAULT_APP_SETTINGS, SUPPORTED_AREAS, SUPPORTED_CITIES } from '../mockData';

function getDatabaseSyncCtor(): typeof DatabaseSyncType {
  const sqlite = (process as unknown as { getBuiltinModule: (id: string) => { DatabaseSync: typeof DatabaseSyncType } }).getBuiltinModule('node:sqlite');
  if (!sqlite?.DatabaseSync) {
    throw new Error('node:sqlite is unavailable. Node.js 22.5+ is required.');
  }
  return sqlite.DatabaseSync;
}

let cachedDataDir: string | undefined;

export function getDataDir(): string {
  if (cachedDataDir) return cachedDataDir;
  if (process.env.MAIDEASY_DATA_DIR) {
    fs.mkdirSync(process.env.MAIDEASY_DATA_DIR, { recursive: true });
    cachedDataDir = process.env.MAIDEASY_DATA_DIR;
    return cachedDataDir;
  }

  const localDir = path.join(process.cwd(), 'data');
  if (process.env.VERCEL !== '1') {
    try {
      fs.mkdirSync(localDir, { recursive: true });
      fs.accessSync(localDir, fs.constants.W_OK);
      cachedDataDir = localDir;
      return cachedDataDir;
    } catch {
      // Read-only filesystem (e.g. serverless) -> fall back to os.tmpdir()
    }
  }

  const tmpDir = path.join(os.tmpdir(), 'maideasy-data');
  fs.mkdirSync(tmpDir, { recursive: true });
  cachedDataDir = tmpDir;
  return cachedDataDir;
}

declare global {
  var __maideasyDb: DatabaseSyncType | undefined;
  var __maideasyDbInitialized: boolean | undefined;
}

function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function runMigrations(db: DatabaseSyncType) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<string>(
    db.prepare('SELECT name FROM _migrations').all().map((r) => String(r.name))
  );

  const migrations: { name: string; sql: string }[] = [
    {
      name: '001_initial_schema',
      sql: `
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          role TEXT NOT NULL CHECK(role IN ('customer', 'maid', 'admin')),
          name TEXT NOT NULL,
          phone TEXT NOT NULL,
          email TEXT,
          password_hash TEXT,
          photo_url TEXT,
          location TEXT,
          city TEXT,
          area TEXT,
          address TEXT,
          status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended')),
          approval_status TEXT NOT NULL DEFAULT 'approved' CHECK(approval_status IN ('draft', 'pending', 'under_review', 'approved', 'rejected', 'suspended')),
          rejection_reason TEXT,
          profile_completed INTEGER NOT NULL DEFAULT 0,
          fcm_token TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
        CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
        CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
        CREATE INDEX IF NOT EXISTS idx_users_approval ON users(approval_status);

        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

        CREATE TABLE IF NOT EXISTS customers (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL UNIQUE,
          preferred_area TEXT,
          saved_maids TEXT DEFAULT '[]',
          total_bookings INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS maids (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          phone TEXT NOT NULL,
          email TEXT,
          gender TEXT NOT NULL DEFAULT 'female',
          date_of_birth TEXT,
          profile_photo TEXT,
          selfie_url TEXT,
          aadhaar_hash TEXT,
          aadhaar_masked TEXT,
          aadhaar_doc_url TEXT,
          verification_status TEXT NOT NULL DEFAULT 'not_submitted',
          selfie_status TEXT NOT NULL DEFAULT 'not_captured',
          approval_status TEXT NOT NULL DEFAULT 'under_review',
          location TEXT NOT NULL,
          city TEXT NOT NULL,
          area TEXT NOT NULL,
          address TEXT,
          pincode TEXT,
          service_areas TEXT NOT NULL DEFAULT '[]',
          work_radius INTEGER DEFAULT 5,
          qualification TEXT,
          experience INTEGER DEFAULT 0,
          services TEXT NOT NULL DEFAULT '[]',
          languages TEXT DEFAULT '[]',
          bio TEXT,
          hourly_price REAL,
          daily_price REAL,
          monthly_price REAL,
          availability TEXT NOT NULL DEFAULT 'available',
          rating REAL,
          total_ratings INTEGER NOT NULL DEFAULT 0,
          total_bookings INTEGER NOT NULL DEFAULT 0,
          completed_bookings INTEGER NOT NULL DEFAULT 0,
          profile_views INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          rejection_reason TEXT,
          admin_notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_maids_approval_active ON maids(approval_status, is_active);
        CREATE INDEX IF NOT EXISTS idx_maids_city_area ON maids(city, area);
        CREATE INDEX IF NOT EXISTS idx_maids_user_id ON maids(user_id);

        CREATE TABLE IF NOT EXISTS bookings (
          id TEXT PRIMARY KEY,
          booking_number TEXT NOT NULL UNIQUE,
          customer_id TEXT NOT NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT,
          maid_id TEXT NOT NULL,
          maid_name TEXT NOT NULL,
          maid_photo TEXT,
          service_id TEXT NOT NULL,
          service_name TEXT NOT NULL,
          date TEXT NOT NULL,
          time TEXT,
          duration INTEGER DEFAULT 1,
          pricing_type TEXT NOT NULL DEFAULT 'hourly',
          service_amount REAL NOT NULL,
          platform_fee REAL NOT NULL DEFAULT 0,
          tax REAL NOT NULL DEFAULT 0,
          discount REAL NOT NULL DEFAULT 0,
          total_amount REAL NOT NULL,
          payment_status TEXT NOT NULL DEFAULT 'unpaid',
          payment_gateway TEXT,
          transaction_id TEXT,
          booking_status TEXT NOT NULL DEFAULT 'awaiting_maid',
          customer_address TEXT NOT NULL,
          customer_area TEXT NOT NULL,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id);
        CREATE INDEX IF NOT EXISTS idx_bookings_maid ON bookings(maid_id);
        CREATE INDEX IF NOT EXISTS idx_bookings_maid_date ON bookings(maid_id, date, booking_status);

        CREATE TABLE IF NOT EXISTS payments (
          id TEXT PRIMARY KEY,
          booking_id TEXT NOT NULL,
          booking_number TEXT NOT NULL,
          user_id TEXT NOT NULL,
          gateway TEXT NOT NULL,
          transaction_id TEXT,
          amount REAL NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);
        CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);

        CREATE TABLE IF NOT EXISTS notifications (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          type TEXT NOT NULL,
          read INTEGER NOT NULL DEFAULT 0,
          data TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);

        CREATE TABLE IF NOT EXISTS reviews (
          id TEXT PRIMARY KEY,
          maid_id TEXT NOT NULL,
          customer_id TEXT NOT NULL,
          customer_name TEXT NOT NULL,
          booking_id TEXT,
          rating INTEGER NOT NULL,
          comment TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_reviews_maid ON reviews(maid_id);

        CREATE TABLE IF NOT EXISTS locations_cities (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          state TEXT NOT NULL,
          is_operational INTEGER NOT NULL DEFAULT 1,
          display_order INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT
        );

        CREATE TABLE IF NOT EXISTS locations_localities (
          id TEXT PRIMARY KEY,
          city_id TEXT,
          city_name TEXT NOT NULL,
          name TEXT NOT NULL,
          is_operational INTEGER NOT NULL DEFAULT 1,
          is_custom_locality INTEGER NOT NULL DEFAULT 0,
          status TEXT DEFAULT 'approved',
          created_at TEXT NOT NULL,
          updated_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_localities_city ON locations_localities(city_name, is_operational);

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `,
    },
  ];

  const insertMigration = db.prepare('INSERT OR IGNORE INTO _migrations (name, applied_at) VALUES (?, ?)');
  for (const m of migrations) {
    if (!applied.has(m.name)) {
      db.exec('BEGIN;');
      try {
        db.exec(m.sql);
        insertMigration.run(m.name, new Date().toISOString());
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  }
}

function seedInitialConfigIfNeeded(db: DatabaseSyncType) {
  const now = new Date().toISOString();

  // 1. Ensure default global settings exist (non-destructive)
  const existingSettings = db.prepare('SELECT key FROM settings WHERE key = ?').get('global');
  if (!existingSettings) {
    db.prepare('INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run(
      'global',
      JSON.stringify(DEFAULT_APP_SETTINGS),
      now
    );
  }

  // 2. Ensure default cities & localities exist if table is completely empty
  const cityCountRow = db.prepare('SELECT COUNT(*) as count FROM locations_cities').get() as { count: number };
  if (Number(cityCountRow?.count ?? 0) === 0) {
    const insertCity = db.prepare(
      'INSERT OR IGNORE INTO locations_cities (id, name, state, is_operational, display_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const insertLoc = db.prepare(
      'INSERT OR IGNORE INTO locations_localities (id, city_id, city_name, name, is_operational, is_custom_locality, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );

    SUPPORTED_CITIES.forEach((cityName, idx) => {
      const cityId = `city-${cityName.toLowerCase().replace(/\s+/g, '-')}`;
      insertCity.run(cityId, cityName, 'Chhattisgarh', 1, idx + 1, now);

      const areas = SUPPORTED_AREAS[cityName] || [];
      for (const areaName of areas) {
        const locId = `loc-${cityName.toLowerCase()}-${areaName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        insertLoc.run(locId, cityId, cityName, areaName, 1, 0, 'approved', now);
      }
    });
  }

  // 3. Optional env-based first-run admin initialization (never hardcodes passwords)
  const adminCountRow = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin'").get() as { count: number };
  if (Number(adminCountRow?.count ?? 0) === 0) {
    const envAdminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const envAdminPassword = process.env.ADMIN_PASSWORD;
    if (envAdminEmail && envAdminPassword && envAdminPassword.length >= 8) {
      const adminId = `admin-${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO users (id, role, name, phone, email, password_hash, status, approval_status, profile_completed, created_at, updated_at)
         VALUES (?, 'admin', ?, ?, ?, ?, 'active', 'approved', 1, ?, ?)`
      ).run(
        adminId,
        process.env.ADMIN_NAME?.trim() || 'Platform Administrator',
        process.env.ADMIN_PHONE?.trim() || '9000000001',
        envAdminEmail,
        hashPasswordSync(envAdminPassword),
        now,
        now
      );
    }
  }

  // 4. Seed one example approved maid for immediate booking on fresh installations (non-destructive)
  const maidCountRow = db.prepare('SELECT COUNT(*) as count FROM maids').get() as { count: number };
  if (Number(maidCountRow?.count ?? 0) === 0) {
    const exampleUserId = 'user-m1';
    const exampleMaidId = 'maid-1';
    db.prepare(
      `INSERT OR IGNORE INTO users (
        id, role, name, phone, email, photo_url, location, city, area, address,
        status, approval_status, profile_completed, created_at, updated_at
      ) VALUES (?, 'maid', ?, ?, ?, ?, 'Bhilai', 'Bhilai', 'Nehru Nagar', ?, 'active', 'approved', 1, ?, ?)`
    ).run(
      exampleUserId,
      'Sunita Verma',
      '9876543210',
      'sunita.verma@maideasy.in',
      '/images/hero_maid_professional.jpg',
      'House 12, Street 4, Nehru Nagar, Bhilai',
      now,
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO maids (
        id, user_id, name, phone, email, gender, profile_photo,
        verification_status, selfie_status, approval_status, aadhaar_masked,
        location, city, area, address, pincode, service_areas, work_radius,
        qualification, experience, services, languages, bio,
        hourly_price, daily_price, monthly_price, availability,
        rating, total_ratings, total_bookings, completed_bookings, profile_views,
        is_active, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, 'female', ?,
        'verified', 'verified', 'approved', 'XXXX-XXXX-XXXX-4521',
        'Bhilai', 'Bhilai', 'Nehru Nagar', ?, '490020', ?, 5,
        'Higher Secondary (12th)', 6, ?, ?, ?,
        150, 450, 3500, 'available',
        4.8, 0, 0, 0, 0,
        1, ?, ?
      )`
    ).run(
      exampleMaidId,
      exampleUserId,
      'Sunita Verma',
      '9876543210',
      'sunita.verma@maideasy.in',
      '/images/hero_maid_professional.jpg',
      'House 12, Street 4, Nehru Nagar, Bhilai',
      JSON.stringify(['Nehru Nagar', 'Sector 7', 'Sector 6', 'Smriti Nagar', 'Supela']),
      JSON.stringify(['Cleaning', 'Cooking', 'House Help']),
      JSON.stringify(['Hindi', 'Chhattisgarhi']),
      'Experienced household cook and cleaning specialist with 6+ years of service in Bhilai.',
      now,
      now
    );
  }
}

export function getDb(): DatabaseSyncType {
  if (!globalThis.__maideasyDb) {
    const dataDir = getDataDir();
    const dbPath = path.join(dataDir, 'maideasy.db');
    const DatabaseSync = getDatabaseSyncCtor();
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec('PRAGMA busy_timeout = 5000;');
    globalThis.__maideasyDb = db;
  }

  if (!globalThis.__maideasyDbInitialized) {
    runMigrations(globalThis.__maideasyDb);
    seedInitialConfigIfNeeded(globalThis.__maideasyDb);
    globalThis.__maideasyDbInitialized = true;
  }

  return globalThis.__maideasyDb;
}
