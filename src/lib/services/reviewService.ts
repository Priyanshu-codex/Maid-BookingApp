import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  onSnapshot,
  Unsubscribe,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config';
import { Review } from '../types';
import { cleanFirestoreData } from '../utils';
import { apiJson, createSubscription, emitTopic } from '../realtime-bus';

export async function createReview(
  data: Omit<Review, 'id' | 'createdAt'>
): Promise<{ success: boolean; reviewId?: string; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ success: boolean; reviewId?: string; error?: string }>('/api/reviews', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      emitTopic('reviews');
      emitTopic('maids');
      return res;
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to submit review.',
      };
    }
  }

  try {
    const reviewId = `rev-${Date.now()}`;
    const newReview: Review = {
      ...data,
      id: reviewId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'reviews', reviewId), cleanFirestoreData(newReview));
    return { success: true, reviewId };
  } catch (err) {
    console.error('Error creating review in Firestore:', err);
    return { success: false, error: 'Failed to submit review.' };
  }
}

export async function fetchMaidReviews(maidId: string): Promise<Review[]> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ reviews: Review[] }>(
        `/api/reviews?maidId=${encodeURIComponent(maidId)}`,
        { cache: 'no-store' }
      );
      return res.reviews || [];
    } catch {
      return [];
    }
  }

  try {
    const snap = await getDocs(query(collection(db, 'reviews'), where('maidId', '==', maidId)));
    return snap.docs.map((d) => d.data() as Review);
  } catch (err) {
    console.warn('Error fetching maid reviews from Firestore:', err);
    return [];
  }
}

export function subscribeToMaidReviews(
  maidId: string,
  callback: (reviews: Review[]) => void
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription('reviews', async () => {
      const list = await fetchMaidReviews(maidId);
      callback(list);
    });
  }

  const q = query(collection(db, 'reviews'), where('maidId', '==', maidId));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as Review);
      list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      callback(list);
    },
    () => callback([])
  );
}

export async function fetchReviewById(reviewId: string): Promise<Review | null> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ review: Review }>(`/api/reviews/${encodeURIComponent(reviewId)}`, {
        cache: 'no-store',
      });
      return res.review || null;
    } catch {
      return null;
    }
  }

  try {
    const snap = await getDoc(doc(db, 'reviews', reviewId));
    if (snap.exists()) return snap.data() as Review;
  } catch (err) {
    console.error('Error fetching review by ID from Firestore:', err);
  }
  return null;
}

export async function updateReview(
  reviewId: string,
  updates: Partial<Pick<Review, 'rating' | 'comment'>>
): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/reviews/${encodeURIComponent(reviewId)}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
      emitTopic('reviews');
      emitTopic('maids');
      return true;
    } catch {
      return false;
    }
  }

  try {
    await updateDoc(doc(db, 'reviews', reviewId), { ...updates, updatedAt: new Date().toISOString() });
    return true;
  } catch (err) {
    console.error('Error updating review in Firestore:', err);
    return false;
  }
}

export async function deleteReview(reviewId: string): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/reviews/${encodeURIComponent(reviewId)}`, {
        method: 'DELETE',
      });
      emitTopic('reviews');
      emitTopic('maids');
      return true;
    } catch {
      return false;
    }
  }

  try {
    await deleteDoc(doc(db, 'reviews', reviewId));
    return true;
  } catch (err) {
    console.error('Error deleting review from Firestore:', err);
    return false;
  }
}
