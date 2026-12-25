'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  sendPasswordResetEmail,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from './firebase/config';
import { UserRole, User, ApprovalStatus } from './types';
import { cleanFirestoreData } from './utils';
import { emitTopic } from './realtime-bus';

export function isProfileComplete(u: Partial<User> | null | undefined): boolean {
  if (!u) return false;
  if (u.role === 'admin') return true;
  if (u.profileCompleted === false) return false;

  const hasValidName =
    !!u.name && u.name.trim().length >= 2 && !u.name.startsWith('User ') && u.name !== 'Google User';
  if (!hasValidName) return false;

  const digits = (u.phone || '').replace(/\D/g, '');
  const hasValidPhone = digits.length === 10;
  if (!hasValidPhone) return false;

  const hasValidRole = u.role === 'customer' || u.role === 'maid';
  if (!hasValidRole) return false;

  const hasValidCity = !!(u.city || u.location);
  if (!hasValidCity) return false;

  const hasValidArea = !!u.area && u.area.trim().length > 0;
  if (!hasValidArea) return false;

  if (u.role === 'customer') {
    const hasValidAddress = !!u.address && u.address.trim().length >= 5;
    if (!hasValidAddress) return false;
  }

  if (u.role === 'maid' && u.profileCompleted !== true) {
    return false;
  }

  return true;
}

interface AuthResult {
  success: boolean;
  isNewUser?: boolean;
  role?: UserRole;
  approvalStatus?: ApprovalStatus;
  rejectionReason?: string;
  error?: string;
}

interface AuthContextValue {
  user: User | null;
  role: UserRole | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isInitializing: boolean;
  login: (role: UserRole, emailOrPhone: string, password?: string) => Promise<AuthResult>;
  adminLogin: (emailOrPhone: string, password: string) => Promise<AuthResult>;
  loginWithGoogle: (role: UserRole) => Promise<AuthResult>;
  resetPassword: (emailOrPhone: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  signup: (
    role: UserRole,
    name: string,
    phone: string,
    password?: string,
    additionalData?: Partial<User>
  ) => Promise<AuthResult>;
  updateUser: (updates: Partial<User>) => void;
  completeProfile: (
    profileData: Partial<User>
  ) => Promise<{ success: boolean; user?: User; error?: string }>;
  switchRole: (role: UserRole) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function formatSyntheticEmail(phoneOrEmail: string): string {
  if (phoneOrEmail.includes('@')) return phoneOrEmail.trim().toLowerCase();
  const digits = phoneOrEmail.replace(/\D/g, '');
  return `user_${digits}@maideasy.in`;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);
  // Prevents onAuthStateChanged from creating a default 'customer' doc while
  // loginWithGoogle or signup is creating the account with its selected role.
  const authFlowInProgressRef = useRef(false);

  useEffect(() => {
    let mounted = true;

    if (!isFirebaseConfigured) {
      fetch('/api/auth/me', { credentials: 'include', cache: 'no-store' })
        .then((r) => r.json())
        .then((data: { authenticated?: boolean; user?: User | null }) => {
          if (mounted) {
            setUser(data.authenticated && data.user ? data.user : null);
          }
        })
        .catch(() => {
          if (mounted) setUser(null);
        })
        .finally(() => {
          if (mounted) setIsInitializing(false);
        });
      return () => {
        mounted = false;
      };
    }

    const unsubscribe = onAuthStateChanged(auth, async (fbUser: FirebaseUser | null) => {
      if (!mounted) return;
      if (fbUser) {
        try {
          const userDocRef = doc(db, 'users', fbUser.uid);
          const snap = await getDoc(userDocRef);
          if (snap.exists()) {
            const data = snap.data() as User;
            let approvalStatus = data.approvalStatus;
            let rejectionReason = data.rejectionReason;

            if (data.role === 'maid') {
              let maidSnap = await getDoc(doc(db, 'maids', `maid-${fbUser.uid}`)).catch(() => null);
              if (!maidSnap || !maidSnap.exists()) {
                maidSnap = await getDoc(doc(db, 'maids', fbUser.uid)).catch(() => null);
              }
              if (maidSnap && maidSnap.exists()) {
                const mData = maidSnap.data();
                if (mData.approvalStatus) approvalStatus = mData.approvalStatus;
                if (mData.rejectionReason) rejectionReason = mData.rejectionReason;
              }
            }

            const complete = isProfileComplete(data);
            if (data.role === 'customer') {
              approvalStatus = 'approved';
            } else if (!approvalStatus) {
              approvalStatus = data.role === 'admin' || (data.status === 'active' && complete) ? 'approved' : 'pending';
            }

            setUser({
              ...data,
              id: fbUser.uid,
              role: data.role || 'customer',
              approvalStatus,
              rejectionReason,
              profileCompleted: complete,
            });
          } else if (!authFlowInProgressRef.current) {
            const pendingUser: User = {
              id: fbUser.uid,
              role: 'customer',
              name: fbUser.displayName || '',
              phone: fbUser.phoneNumber || '',
              email: fbUser.email || undefined,
              photoUrl: fbUser.photoURL || undefined,
              status: 'active',
              approvalStatus: 'approved',
              profileCompleted: false,
              createdAt: new Date().toISOString(),
            };
            await setDoc(userDocRef, cleanFirestoreData(pendingUser), { merge: true });
            await setDoc(
              doc(db, 'customers', fbUser.uid),
              cleanFirestoreData({
                ...pendingUser,
                role: 'customer',
                totalBookings: 0,
                savedMaids: [],
              }),
              { merge: true }
            ).catch(() => {});
            setUser(pendingUser);
          }
        } catch (err) {
          console.warn('Error syncing auth state from Firestore:', err);
        }
      } else {
        setUser(null);
      }
      setIsInitializing(false);
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const login = useCallback(
    async (role: UserRole, emailOrPhone: string, password?: string): Promise<AuthResult> => {
      setIsLoading(true);
      try {
        if (!isFirebaseConfigured) {
          const res = await fetch('/api/auth/login', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role, emailOrPhone, password }),
          });
          const data = (await res.json()) as AuthResult & { user?: User };
          if (res.ok && data.success && data.user) {
            setUser(data.user);
            emitTopic('notifications');
          }
          setIsLoading(false);
          return data;
        }

        const email = formatSyntheticEmail(emailOrPhone);
        const pass = password || '';
        const cred = await signInWithEmailAndPassword(auth, email, pass);
        const uid = cred.user.uid;
        const snap = await getDoc(doc(db, 'users', uid));
        if (snap.exists()) {
          const data = snap.data() as User;
          if (data.status === 'suspended') {
            await signOut(auth);
            setIsLoading(false);
            return { success: false, error: 'Your account has been suspended. Please contact support.' };
          }
          let approvalStatus = data.approvalStatus;
          let rejectionReason = data.rejectionReason;
          if (data.role === 'maid') {
            let maidSnap = await getDoc(doc(db, 'maids', `maid-${uid}`)).catch(() => null);
            if (!maidSnap || !maidSnap.exists()) {
              maidSnap = await getDoc(doc(db, 'maids', uid)).catch(() => null);
            }
            if (maidSnap && maidSnap.exists()) {
              const mData = maidSnap.data();
              if (mData.approvalStatus) approvalStatus = mData.approvalStatus;
              if (mData.rejectionReason) rejectionReason = mData.rejectionReason;
            }
          }
          const complete = isProfileComplete(data);
          const resolvedUser: User = {
            ...data,
            id: uid,
            role: data.role || role,
            approvalStatus: data.role === 'customer' ? 'approved' : approvalStatus || 'pending',
            rejectionReason,
            profileCompleted: complete,
          };
          setUser(resolvedUser);
          setIsLoading(false);
          return {
            success: true,
            isNewUser: !complete,
            role: resolvedUser.role,
            approvalStatus: resolvedUser.approvalStatus,
            rejectionReason: resolvedUser.rejectionReason,
          };
        }
        setIsLoading(false);
        return { success: false, error: 'User profile not found.' };
      } catch (err: unknown) {
        setIsLoading(false);
        return {
          success: false,
          error: (err as Error)?.message || 'Invalid credentials or login failure.',
        };
      }
    },
    []
  );

  const adminLogin = useCallback(
    async (emailOrPhone: string, password: string): Promise<AuthResult> => {
      setIsLoading(true);
      try {
        if (!isFirebaseConfigured) {
          const res = await fetch('/api/auth/admin/login', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ emailOrPhone, password }),
          });
          const data = (await res.json()) as AuthResult & { user?: User };
          if (res.ok && data.success && data.user) {
            setUser(data.user);
            emitTopic('notifications');
          }
          setIsLoading(false);
          return data;
        }

        const email = formatSyntheticEmail(emailOrPhone);
        const cred = await signInWithEmailAndPassword(auth, email, password);
        const uid = cred.user.uid;
        const snap = await getDoc(doc(db, 'users', uid));
        if (!snap.exists() || (snap.data() as User).role !== 'admin') {
          await signOut(auth);
          setIsLoading(false);
          return { success: false, error: 'Access Denied: You do not have administrator permissions.' };
        }
        const adminUser: User = { ...(snap.data() as User), id: uid, role: 'admin', profileCompleted: true };
        setUser(adminUser);
        setIsLoading(false);
        return { success: true, isNewUser: false, role: 'admin' };
      } catch (err: unknown) {
        setIsLoading(false);
        return { success: false, error: (err as Error)?.message || 'Admin authentication failed.' };
      }
    },
    []
  );

  const loginWithGoogle = useCallback(async (role: UserRole): Promise<AuthResult> => {
    if (!isFirebaseConfigured) {
      return {
        success: false,
        error: 'Google Sign-In requires Firebase OAuth configuration. Please sign in with your email/mobile number and password.',
      };
    }

    setIsLoading(true);
    authFlowInProgressRef.current = true;
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      const fbUser = result.user;
      const userDocRef = doc(db, 'users', fbUser.uid);
      const snap = await getDoc(userDocRef);

      if (snap.exists()) {
        const data = snap.data() as User;
        if (data.status === 'suspended') {
          await signOut(auth);
          authFlowInProgressRef.current = false;
          setIsLoading(false);
          return { success: false, error: 'Your account has been suspended. Please contact support.' };
        }
        let approvalStatus = data.approvalStatus;
        let rejectionReason = data.rejectionReason;
        if (data.role === 'maid') {
          let maidSnap = await getDoc(doc(db, 'maids', `maid-${fbUser.uid}`)).catch(() => null);
          if (!maidSnap || !maidSnap.exists()) {
            maidSnap = await getDoc(doc(db, 'maids', fbUser.uid)).catch(() => null);
          }
          if (maidSnap && maidSnap.exists()) {
            const mData = maidSnap.data();
            if (mData.approvalStatus) approvalStatus = mData.approvalStatus;
            if (mData.rejectionReason) rejectionReason = mData.rejectionReason;
          }
        }
        const complete = isProfileComplete(data);
        const resolvedUser: User = {
          ...data,
          id: fbUser.uid,
          role: data.role || role,
          approvalStatus: data.role === 'customer' ? 'approved' : approvalStatus || 'pending',
          rejectionReason,
          profileCompleted: complete,
        };
        setUser(resolvedUser);
        authFlowInProgressRef.current = false;
        setIsLoading(false);
        return {
          success: true,
          isNewUser: !complete,
          role: resolvedUser.role,
          approvalStatus: resolvedUser.approvalStatus,
          rejectionReason: resolvedUser.rejectionReason,
        };
      }

      const safeRole: UserRole = role === 'maid' ? 'maid' : 'customer';
      const pendingUser: User = {
        id: fbUser.uid,
        role: safeRole,
        name: fbUser.displayName || '',
        phone: fbUser.phoneNumber || '',
        email: fbUser.email || undefined,
        photoUrl: fbUser.photoURL || undefined,
        status: 'active',
        approvalStatus: safeRole === 'customer' ? 'approved' : 'pending',
        profileCompleted: false,
        createdAt: new Date().toISOString(),
      };
      await setDoc(userDocRef, cleanFirestoreData(pendingUser), { merge: true });
      if (safeRole === 'customer') {
        await setDoc(
          doc(db, 'customers', fbUser.uid),
          cleanFirestoreData({
            ...pendingUser,
            role: 'customer',
            totalBookings: 0,
            savedMaids: [],
          }),
          { merge: true }
        ).catch(() => {});
      }
      setUser(pendingUser);
      authFlowInProgressRef.current = false;
      setIsLoading(false);
      return {
        success: true,
        isNewUser: true,
        role: safeRole,
        approvalStatus: safeRole === 'customer' ? 'approved' : 'pending',
      };
    } catch (err: unknown) {
      authFlowInProgressRef.current = false;
      setIsLoading(false);
      return { success: false, error: (err as Error)?.message || 'Google Sign-In failed.' };
    }
  }, []);

  const signup = useCallback(
    async (
      role: UserRole,
      name: string,
      phone: string,
      password?: string,
      additionalData?: Partial<User>
    ): Promise<AuthResult> => {
      setIsLoading(true);
      if (role === 'admin') {
        setIsLoading(false);
        return { success: false, error: 'Admin accounts cannot be created via public signup.' };
      }

      try {
        if (!isFirebaseConfigured) {
          const res = await fetch('/api/auth/signup', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role, name, phone, password, additionalData }),
          });
          const data = (await res.json()) as AuthResult & { user?: User };
          if (res.ok && data.success && data.user) {
            setUser(data.user);
            emitTopic('users');
          }
          setIsLoading(false);
          return data;
        }

        const pass = password || '';
        const userEmail = additionalData?.email || formatSyntheticEmail(phone);
        const cred = await createUserWithEmailAndPassword(auth, userEmail, pass);
        const uid = cred.user.uid;
        const cleanPhoneDigits = (phone || '').replace(/\D/g, '');
        const isComplete =
          role === 'customer'
            ? Boolean(
                name &&
                  name.trim().length >= 2 &&
                  cleanPhoneDigits.length === 10 &&
                  (additionalData?.area || additionalData?.location || additionalData?.city) &&
                  additionalData?.address &&
                  additionalData.address.trim().length >= 5
              )
            : false;

        const newUser: User = {
          id: uid,
          role,
          name,
          phone,
          email: additionalData?.email || (userEmail.includes('@maideasy.in') ? undefined : userEmail),
          location: additionalData?.location || additionalData?.city || 'Bhilai',
          city: additionalData?.city || additionalData?.location || 'Bhilai',
          area: additionalData?.area || '',
          address: additionalData?.address || '',
          status: 'active',
          approvalStatus: role === 'customer' ? 'approved' : 'pending',
          profileCompleted: isComplete,
          createdAt: new Date().toISOString(),
        };

        await setDoc(doc(db, 'users', uid), cleanFirestoreData(newUser), { merge: true });
        if (role === 'customer') {
          await setDoc(
            doc(db, 'customers', uid),
            cleanFirestoreData({
              ...newUser,
              role: 'customer',
              preferredArea: newUser.area || undefined,
              totalBookings: 0,
              savedMaids: [],
            }),
            { merge: true }
          ).catch(() => {});
        }
        setUser(newUser);
        setIsLoading(false);
        return {
          success: true,
          isNewUser: !isComplete,
          role,
          approvalStatus: newUser.approvalStatus,
        };
      } catch (err: unknown) {
        setIsLoading(false);
        return { success: false, error: (err as Error)?.message || 'Sign up failed.' };
      }
    },
    []
  );

  const completeProfile = useCallback(
    async (profileData: Partial<User>): Promise<{ success: boolean; user?: User; error?: string }> => {
      setIsLoading(true);
      try {
        if (!isFirebaseConfigured) {
          const res = await fetch('/api/auth/complete-profile', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(profileData),
          });
          const data = (await res.json()) as { success: boolean; user?: User; error?: string };
          if (res.ok && data.success && data.user) {
            setUser(data.user);
            emitTopic('users');
          }
          setIsLoading(false);
          return data;
        }

        const currentAuthUser = auth.currentUser;
        const targetUid = currentAuthUser?.uid || user?.id;
        if (!targetUid) {
          setIsLoading(false);
          return { success: false, error: 'Authentication session not found. Please log in again.' };
        }
        const { completeUserProfile } = await import('./services/userService');
        const res = await completeUserProfile({
          ...user,
          ...profileData,
          id: targetUid,
          role: (profileData.role || user?.role || 'customer') as UserRole,
          name: profileData.name || user?.name || '',
        });
        if (res.success && res.user) {
          const fullUser: User = { ...res.user, profileCompleted: true };
          setUser(fullUser);
          setIsLoading(false);
          return { success: true, user: fullUser };
        }
        setIsLoading(false);
        return { success: false, error: res.error || 'Failed to complete profile.' };
      } catch (err: unknown) {
        setIsLoading(false);
        return { success: false, error: (err as Error)?.message || 'Failed to save profile.' };
      }
    },
    [user]
  );

  const resetPassword = useCallback(
    async (emailOrPhone: string): Promise<{ success: boolean; error?: string }> => {
      if (!isFirebaseConfigured) {
        return {
          success: false,
          error: 'Password reset emails require Firebase Authentication to be configured.',
        };
      }
      const trimmed = emailOrPhone.trim();
      if (!trimmed || !trimmed.includes('@')) {
        return {
          success: false,
          error: 'Please enter the email address associated with your account.',
        };
      }
      try {
        await sendPasswordResetEmail(auth, trimmed.toLowerCase());
        return { success: true };
      } catch (err: unknown) {
        return {
          success: false,
          error: (err as Error)?.message || 'Failed to send password reset email.',
        };
      }
    },
    []
  );

  const logout = useCallback(() => {
    if (!isFirebaseConfigured) {
      fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    } else {
      signOut(auth).catch(() => {});
    }
    setUser(null);
  }, []);

  const updateUser = useCallback((updates: Partial<User>) => {
    setUser((prev) => {
      if (prev) return { ...prev, ...updates };
      if (updates.id && updates.role) return updates as User;
      return null;
    });
  }, []);

  const switchRole = useCallback(() => {
    // Role switching requires authenticating as the target account.
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        role: user?.role ?? null,
        isAuthenticated: !!user,
        isLoading,
        isInitializing,
        login,
        adminLogin,
        loginWithGoogle,
        resetPassword,
        logout,
        signup,
        updateUser,
        completeProfile,
        switchRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
