import { getMessaging, getToken, onMessage, Messaging, Unsubscribe } from 'firebase/messaging';
import { app, isFirebaseConfigured } from './config';

export async function initMessaging(): Promise<Messaging | null> {
  if (!isFirebaseConfigured || typeof window === 'undefined') return null;
  const isSupported = 'serviceWorker' in navigator && 'PushManager' in window;
  if (!isSupported) return null;

  try {
    const messaging = getMessaging(app);
    return messaging;
  } catch (error) {
    console.warn('Firebase Messaging initialisation failed:', error);
    return null;
  }
}

export async function requestFCMToken(): Promise<string | null> {
  if (!isFirebaseConfigured || typeof window === 'undefined') return null;
  try {
    if ('Notification' in window && Notification.permission === 'default') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return null;
    } else if ('Notification' in window && Notification.permission !== 'granted') {
      return null;
    }

    const messaging = await initMessaging();
    if (!messaging) return null;

    const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
    if (!vapidKey || vapidKey.includes('your_fcm')) return null;

    const registration = await navigator.serviceWorker
      .register('/firebase-messaging-sw.js')
      .catch(() => undefined);

    const token = await getToken(messaging, {
      vapidKey,
      ...(registration ? { serviceWorkerRegistration: registration } : {}),
    });
    return token || null;
  } catch (error) {
    console.warn('Failed to obtain FCM token:', error);
    return null;
  }
}

export function onForegroundNotification(callback: (payload: unknown) => void): () => void {
  if (!isFirebaseConfigured || typeof window === 'undefined') return () => {};
  let unsub: Unsubscribe | undefined;
  let cancelled = false;

  initMessaging().then((messaging) => {
    if (!cancelled && messaging) {
      unsub = onMessage(messaging, (payload) => {
        callback(payload);
      });
    }
  });

  return () => {
    cancelled = true;
    if (unsub) unsub();
  };
}
