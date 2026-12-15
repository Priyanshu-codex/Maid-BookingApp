import crypto from 'node:crypto';
import { getDb } from './db';
import type { Notification } from '../types';

export function insertNotification(payload: {
  userId: string;
  title: string;
  message: string;
  type: Notification['type'];
  data?: Record<string, string>;
}): Notification {
  const db = getDb();
  const id = `notif-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO notifications (id, user_id, title, message, type, read, data, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
  ).run(
    id,
    payload.userId,
    payload.title,
    payload.message,
    payload.type,
    payload.data ? JSON.stringify(payload.data) : null,
    createdAt
  );

  return {
    id,
    userId: payload.userId,
    title: payload.title,
    message: payload.message,
    type: payload.type,
    read: false,
    createdAt,
    data: payload.data,
  };
}
