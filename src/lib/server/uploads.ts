import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from './db';

export function getUploadsRoot(): string {
  return path.join(getDataDir(), 'uploads');
}
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export function sanitizeRelativePath(relPath: string): string {
  const normalized = relPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, '_'))
    .join('/');

  if (!normalized) {
    throw new Error('Invalid upload path.');
  }
  return normalized;
}

export function resolveUploadPath(relPath: string): string {
  const clean = sanitizeRelativePath(relPath);
  const uploadsRoot = getUploadsRoot();
  const full = path.resolve(uploadsRoot, clean);
  const rootResolved = path.resolve(uploadsRoot);
  if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved) {
    throw new Error('Path traversal rejected.');
  }
  return full;
}

export async function saveUploadedFile(relPath: string, file: File): Promise<string> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds 5MB limit.');
  }
  const arrayBuf = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  const cleanRel = sanitizeRelativePath(relPath);
  const absPath = resolveUploadPath(cleanRel);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buffer);
  return `/api/files/${cleanRel}`;
}

export function saveDataUrl(relPath: string, dataUrl: string): string {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('Invalid data URL format.');
  }
  const mime = match[1].toLowerCase();
  const ext = MIME_TO_EXT[mime];
  if (!ext) {
    throw new Error(`Unsupported file type: ${mime}`);
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('Uploaded file exceeds 5MB limit.');
  }

  let cleanRel = sanitizeRelativePath(relPath);
  if (!/\.[a-z0-9]+$/i.test(cleanRel)) {
    cleanRel = `${cleanRel}.${ext}`;
  }
  const absPath = resolveUploadPath(cleanRel);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buffer);
  return `/api/files/${cleanRel}`;
}

export function deleteUploadedFile(relPathOrUrl: string): boolean {
  try {
    const stripped = relPathOrUrl.replace(/^\/api\/files\//, '');
    const absPath = resolveUploadPath(stripped);
    if (fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.pdf':
      return 'application/pdf';
    default:
      return 'application/octet-stream';
  }
}
