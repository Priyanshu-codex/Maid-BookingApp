import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  Unsubscribe,
  writeBatch,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config';
import { Notification } from '../types';
import { cleanFirestoreData } from '../utils';
import { apiJson, createSubscription, emitTopic } from '../realtime-bus';

export async function fetchUserNotifications(userId: string): Promise<Notification[]> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ notifications: Notification[] }>('/api/notifications', {
        cache: 'no-store',
      });
      return res.notifications || [];
    } catch {
      return [];
    }
  }

  try {
    const ref = collection(db, 'notifications');
    const q = query(ref, where('userId', '==', userId));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Notification);
  } catch (err) {
    console.warn('Error fetching notifications from Firestore:', err);
    return [];
  }
}

export function subscribeToUserNotifications(
  userId: string,
  callback: (notifications: Notification[]) => void,
  isAdmin = false
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription('notifications', async () => {
      const list = await fetchUserNotifications(userId);
      callback(list);
    });
  }

  const ref = collection(db, 'notifications');
  const q =
    isAdmin && userId !== 'admin'
      ? query(ref, where('userId', 'in', [userId, 'admin']))
      : query(ref, where('userId', '==', userId));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as Notification);
      list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      callback(list);
    },
    (err) => {
      console.warn('Notifications subscription error:', err);
      callback([]);
    }
  );
}

export async function notifyAdminsNewRegistration(payload: {
  id: string;
  name: string;
  role: 'customer' | 'maid';
  phone?: string;
  email?: string;
}): Promise<boolean> {
  if (payload.role !== 'maid') {
    return true;
  }
  return sendAppNotification({
    userId: 'admin',
    title: 'New Maid Application',
    message: `${payload.name}${payload.phone ? ` (${payload.phone})` : ''} registered and is awaiting admin approval.`,
    type: 'maid',
    data: {
      link: `/admin/maids/${payload.id}`,
      targetId: payload.id,
      targetRole: 'maid',
    },
  });
}

export async function sendAppNotification(
  notif: Omit<Notification, 'id' | 'read' | 'createdAt'>
): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>('/api/notifications', {
        method: 'POST',
        body: JSON.stringify(notif),
      });
      emitTopic('notifications');
      return true;
    } catch {
      return false;
    }
  }

  try {
    const notifId = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newNotif: Notification = {
      ...notif,
      id: notifId,
      read: false,
      createdAt: new Date().toISOString(),
    };

    const docRef = doc(db, 'notifications', notifId);
    await setDoc(docRef, cleanFirestoreData(newNotif));
    return true;
  } catch (err) {
    console.error('Error sending app notification to Firestore:', err);
    return false;
  }
}

export async function markNotificationAsRead(notifId: string): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/notifications/${encodeURIComponent(notifId)}`, {
        method: 'PATCH',
      });
      emitTopic('notifications');
      return true;
    } catch {
      return false;
    }
  }

  try {
    const docRef = doc(db, 'notifications', notifId);
    await updateDoc(docRef, { read: true });
    return true;
  } catch (err) {
    console.error('Error marking notification read in Firestore:', err);
    return false;
  }
}

export async function markAllNotificationsAsRead(userId?: string): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>('/api/notifications/mark-all-read', {
        method: 'POST',
      });
      emitTopic('notifications');
      return true;
    } catch {
      return false;
    }
  }

  if (!userId) return false;
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', userId),
      where('read', '==', false)
    );
    const snap = await getDocs(q);
    if (snap.empty) return true;
    const docs = snap.docs;
    const chunkSize = 400;
    for (let i = 0; i < docs.length; i += chunkSize) {
      const batch = writeBatch(db);
      docs.slice(i, i + chunkSize).forEach((d) => {
        batch.update(d.ref, { read: true });
      });
      await batch.commit();
    }
    return true;
  } catch (err) {
    console.error('Error marking all notifications read in Firestore:', err);
    return false;
  }
}

export async function broadcastNotification(
  target: 'all' | 'customers' | 'maids',
  title: string,
  message: string,
  type: Notification['type'] = 'system'
): Promise<{ success: boolean; count: number; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ success: boolean; count: number; error?: string }>('/api/notifications', {
        method: 'POST',
        body: JSON.stringify({ action: 'broadcast', target, title, message, type }),
      });
      emitTopic('notifications');
      return res;
    } catch (err: unknown) {
      return {
        success: false,
        count: 0,
        error: err instanceof Error ? err.message : 'Broadcast failed',
      };
    }
  }

  try {
    const userIds = new Set<string>();

    if (target === 'all' || target === 'customers') {
      const customersSnap = await getDocs(collection(db, 'customers'));
      customersSnap.docs.forEach((d) => userIds.add(d.id));

      const usersSnap = await getDocs(collection(db, 'users'));
      usersSnap.docs.forEach((d) => {
        const data = d.data();
        if (target === 'all' || data.role === 'customer') {
          userIds.add(d.id);
        }
      });
    }

    if (target === 'all' || target === 'maids') {
      const maidsSnap = await getDocs(collection(db, 'maids'));
      maidsSnap.docs.forEach((d) => {
        const mData = d.data() as { userId?: string };
        userIds.add(mData.userId || d.id);
      });
    }

    if (userIds.size === 0) {
      return { success: true, count: 0 };
    }

    const idsArray = Array.from(userIds);
    const chunkSize = 400;
    const now = new Date().toISOString();
    let sentCount = 0;

    for (let i = 0; i < idsArray.length; i += chunkSize) {
      const batch = writeBatch(db);
      const chunk = idsArray.slice(i, i + chunkSize);

      chunk.forEach((uid) => {
        const notifId = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const notifDocRef = doc(db, 'notifications', notifId);
        const newNotif: Notification = {
          id: notifId,
          userId: uid,
          title,
          message,
          type,
          read: false,
          createdAt: now,
        };
        batch.set(notifDocRef, cleanFirestoreData(newNotif));
        sentCount++;
      });

      await batch.commit();
    }

    return { success: true, count: sentCount };
  } catch (err: unknown) {
    console.error('Error broadcasting notification:', err);
    return {
      success: false,
      count: 0,
      error: err instanceof Error ? err.message : 'Broadcast failed',
    };
  }
}

export async function deleteNotification(notifId: string): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/notifications/${encodeURIComponent(notifId)}`, {
        method: 'DELETE',
      });
      emitTopic('notifications');
      return true;
    } catch {
      return false;
    }
  }

  try {
    const docRef = doc(db, 'notifications', notifId);
    await deleteDoc(docRef);
    return true;
  } catch (err) {
    console.error('Error deleting notification from Firestore:', err);
    return false;
  }
}
