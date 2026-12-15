import fs from 'node:fs';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/server/auth';
import { getMimeType, resolveUploadPath } from '@/lib/server/uploads';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path: segments } = await context.params;
    const relPath = segments.join('/');

    // Enforce access control on sensitive documents (selfies & Aadhaar docs)
    const isSensitive =
      /selfie/i.test(relPath) || /aadhaar/i.test(relPath);

    if (isSensitive) {
      const user = await getSessionUser();
      if (!user) {
        return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
      }
      const isAdmin = user.role === 'admin';
      const ownerMatches =
        relPath.startsWith(`maids/${user.id}/`) ||
        relPath.startsWith(`maids/maid-${user.id}/`) ||
        relPath.startsWith(`users/${user.id}/`);

      if (!isAdmin && !ownerMatches) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    }

    const absPath = resolveUploadPath(relPath);
    if (!fs.existsSync(absPath)) {
      return NextResponse.json({ error: 'File not found' }, { status: 404 });
    }

    const data = fs.readFileSync(absPath);
    return new NextResponse(data, {
      status: 200,
      headers: {
        'Content-Type': getMimeType(absPath),
        'Cache-Control': isSensitive ? 'private, no-store' : 'public, max-age=3600',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Invalid file path' }, { status: 400 });
  }
}
