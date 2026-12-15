import { ref, uploadBytes, getDownloadURL, deleteObject, uploadString } from 'firebase/storage';
import { storage, isFirebaseConfigured } from '../firebase/config';
import { apiJson } from '../realtime-bus';

export async function uploadFile(path: string, file: File): Promise<string> {
  if (!isFirebaseConfigured) {
    const formData = new FormData();
    formData.append('path', path);
    formData.append('file', file);
    const res = await fetch('/api/uploads', {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });
    const data = (await res.json()) as { url?: string; error?: string };
    if (!res.ok || !data.url) {
      throw new Error(data.error || 'Upload failed');
    }
    return data.url;
  }

  try {
    const storageRef = ref(storage, path);
    const snapshot = await uploadBytes(storageRef, file);
    const downloadUrl = await getDownloadURL(snapshot.ref);
    return downloadUrl;
  } catch (error) {
    console.error(`Firebase Storage upload error at [${path}]:`, error);
    throw error;
  }
}

export async function uploadDataUrl(path: string, dataUrl: string): Promise<string> {
  if (!isFirebaseConfigured) {
    const data = await apiJson<{ url: string }>('/api/uploads', {
      method: 'POST',
      body: JSON.stringify({ path, dataUrl }),
    });
    return data.url;
  }

  try {
    const storageRef = ref(storage, path);
    const snapshot = await uploadString(storageRef, dataUrl, 'data_url');
    const downloadUrl = await getDownloadURL(snapshot.ref);
    return downloadUrl;
  } catch (error) {
    console.error(`Firebase Storage dataUrl upload error at [${path}]:`, error);
    throw error;
  }
}

export async function deleteStorageFile(path: string): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/uploads?path=${encodeURIComponent(path)}`, {
        method: 'DELETE',
      });
      return true;
    } catch {
      return false;
    }
  }

  try {
    const storageRef = ref(storage, path);
    await deleteObject(storageRef);
    return true;
  } catch (error) {
    console.warn(`Firebase Storage delete warning at [${path}]:`, error);
    return false;
  }
}
