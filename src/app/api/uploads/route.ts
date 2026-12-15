import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/server/auth';
import { deleteUploadedFile, saveDataUrl, saveUploadedFile } from '@/lib/server/uploads';

export async function POST(req: NextRequest) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  try {
    const contentType = req.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      const relPath = String(formData.get('path') || `users/${authResult.user.id}/upload-${Date.now()}`);
      if (!(file instanceof File)) {
        return NextResponse.json({ error: 'File is required.' }, { status: 400 });
      }
      const url = await saveUploadedFile(relPath, file);
      return NextResponse.json({ success: true, url });
    }

    const body = (await req.json()) as { path?: string; dataUrl?: string };
    if (!body.path || !body.dataUrl) {
      return NextResponse.json({ error: 'Path and dataUrl are required.' }, { status: 400 });
    }
    const url = saveDataUrl(body.path, body.dataUrl);
    return NextResponse.json({ success: true, url });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Upload failed.' },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const authResult = await requireAuth();
  if (authResult.error) return authResult.error;

  const pathParam = req.nextUrl.searchParams.get('path') || '';
  if (!pathParam) {
    return NextResponse.json({ error: 'Path required' }, { status: 400 });
  }
  const deleted = deleteUploadedFile(pathParam);
  return NextResponse.json({ success: deleted });
}
