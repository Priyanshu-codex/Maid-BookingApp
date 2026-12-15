import { getDb } from './db';
import { DEFAULT_APP_SETTINGS } from '../mockData';
import type { AppSettings } from '../types';

export function getAppSettingsServer(): AppSettings {
  const db = getDb();
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('global') as
    | { value: string }
    | undefined;
  if (!row?.value) return DEFAULT_APP_SETTINGS;
  try {
    const parsed = JSON.parse(row.value) as Partial<AppSettings>;
    return {
      general: { ...DEFAULT_APP_SETTINGS.general, ...parsed.general },
      location: { ...DEFAULT_APP_SETTINGS.location, ...parsed.location },
      maid: { ...DEFAULT_APP_SETTINGS.maid, ...parsed.maid },
      services: parsed.services && parsed.services.length > 0 ? parsed.services : DEFAULT_APP_SETTINGS.services,
      pricing: { ...DEFAULT_APP_SETTINGS.pricing, ...parsed.pricing },
      booking: { ...DEFAULT_APP_SETTINGS.booking, ...parsed.booking },
      payment: { ...DEFAULT_APP_SETTINGS.payment, ...parsed.payment },
      maintenance: { ...DEFAULT_APP_SETTINGS.maintenance, ...parsed.maintenance },
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export function saveAppSettingsServer(partial: Partial<AppSettings>): AppSettings {
  const db = getDb();
  const current = getAppSettingsServer();
  const merged: AppSettings = {
    general: { ...current.general, ...(partial.general || {}) },
    location: { ...current.location, ...(partial.location || {}) },
    maid: { ...current.maid, ...(partial.maid || {}) },
    services: partial.services ?? current.services,
    pricing: { ...current.pricing, ...(partial.pricing || {}) },
    booking: { ...current.booking, ...(partial.booking || {}) },
    payment: { ...current.payment, ...(partial.payment || {}) },
    maintenance: { ...current.maintenance, ...(partial.maintenance || {}) },
  };
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('global', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(JSON.stringify(merged), now);
  return merged;
}
