import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, setPersistence, browserLocalPersistence, Auth } from 'firebase/auth';
import { getFirestore, Firestore } from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import { initializeAppCheck, ReCaptchaV3Provider, AppCheck } from 'firebase/app-check';

const envApiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
const envProjectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const envRecaptchaKey = process.env.NEXT_PUBLIC_FIREBASE_RECAPTCHA_SITE_KEY;

export const isFirebaseConfigured = Boolean(
  envApiKey &&
    envProjectId &&
    !envApiKey.includes('your_firebase') &&
    !envProjectId.includes('your_project') &&
    process.env.NEXT_PUBLIC_BACKEND_MODE !== 'local'
);

const firebaseConfig = {
  apiKey: envApiKey || 'unconfigured',
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || 'unconfigured.firebaseapp.com',
  projectId: envProjectId || 'unconfigured',
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || 'unconfigured.appspot.com',
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '0',
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || 'unconfigured',
};

let appInstance: FirebaseApp | undefined;
let authInstance: Auth | undefined;
let dbInstance: Firestore | undefined;
let storageInstance: FirebaseStorage | undefined;
let appCheckInstance: AppCheck | undefined;

if (isFirebaseConfigured) {
  appInstance = !getApps().length ? initializeApp(firebaseConfig) : getApp();
  authInstance = getAuth(appInstance);
  dbInstance = getFirestore(appInstance);
  storageInstance = getStorage(appInstance);

  if (typeof window !== 'undefined') {
    // Ensure auth sessions persist across reloads and tabs
    setPersistence(authInstance, browserLocalPersistence).catch(() => {});

    // Optional Firebase App Check (enabled when reCAPTCHA v3 site key is configured)
    if (envRecaptchaKey && !envRecaptchaKey.includes('your_recaptcha')) {
      try {
        appCheckInstance = initializeAppCheck(appInstance, {
          provider: new ReCaptchaV3Provider(envRecaptchaKey),
          isTokenAutoRefreshEnabled: true,
        });
      } catch (err) {
        console.warn('Firebase App Check initialisation skipped:', err);
      }
    }
  }
}

export const app = appInstance as FirebaseApp;
export const auth = authInstance as Auth;
export const db = dbInstance as Firestore;
export const storage = storageInstance as FirebaseStorage;
export const appCheck = appCheckInstance;
