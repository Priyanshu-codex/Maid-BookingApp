import { doc, getDoc, setDoc, onSnapshot, Unsubscribe } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config';
import { AppSettings } from '../types';
import { DEFAULT_APP_SETTINGS } from '../mockData';
import { apiJson, createSubscription, emitTopic } from '../realtime-bus';

const SETTINGS_DOC_PATH = 'settings/global';

export async function fetchAppSettings(): Promise<AppSettings> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ settings: AppSettings }>('/api/settings', { cache: 'no-store' });
      return res.settings;
    } catch (err) {
      console.warn('Failed to fetch settings from API, using defaults:', err);
      return DEFAULT_APP_SETTINGS;
    }
  }

  try {
    const docRef = doc(db, SETTINGS_DOC_PATH);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return snap.data() as AppSettings;
    }
  } catch (err) {
    console.warn('Failed to fetch settings from Firestore, using defaults:', err);
  }
  return DEFAULT_APP_SETTINGS;
}

export function subscribeToAppSettings(
  callback: (settings: AppSettings) => void
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription(
      'settings',
      async () => {
        const s = await fetchAppSettings();
        callback(s);
      },
      15000
    );
  }

  const docRef = doc(db, SETTINGS_DOC_PATH);
  return onSnapshot(
    docRef,
    (snap) => {
      if (snap.exists()) {
        callback(snap.data() as AppSettings);
      } else {
        callback(DEFAULT_APP_SETTINGS);
      }
    },
    (err) => {
      console.warn('Settings subscription error:', err);
      callback(DEFAULT_APP_SETTINGS);
    }
  );
}

export async function updateAppSettings(newSettings: Partial<AppSettings>): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(newSettings),
      });
      emitTopic('settings');
      return true;
    } catch (err) {
      console.error('Failed to update app settings:', err);
      return false;
    }
  }

  try {
    const docRef = doc(db, SETTINGS_DOC_PATH);
    await setDoc(docRef, newSettings, { merge: true });
    return true;
  } catch (err) {
    console.error('Failed to update app settings in Firestore:', err);
    return false;
  }
}
