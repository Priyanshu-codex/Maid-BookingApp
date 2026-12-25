import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  where,
  onSnapshot,
  Unsubscribe,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config';
import { User, Customer, UserRole, ApprovalStatus } from '../types';
import { cleanFirestoreData } from '../utils';
import { apiJson, createSubscription, emitTopic } from '../realtime-bus';

export async function fetchUserById(uid: string): Promise<User | null> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ user: User }>(`/api/users/${encodeURIComponent(uid)}`, {
        cache: 'no-store',
      });
      return res.user || null;
    } catch {
      return null;
    }
  }

  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists()) return snap.data() as User;
  } catch (err) {
    console.warn('Error fetching user from Firestore:', err);
  }
  return null;
}

export function subscribeToUserById(
  uid: string,
  callback: (user: User | null) => void
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription('users', async () => {
      const u = await fetchUserById(uid);
      callback(u);
    });
  }

  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => callback(snap.exists() ? (snap.data() as User) : null),
    () => callback(null)
  );
}

export async function completeUserProfile(
  data: Partial<User> & { id: string; role: UserRole; name: string }
): Promise<{ success: boolean; user?: User; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ success: boolean; user?: User; error?: string }>(
        '/api/auth/complete-profile',
        {
          method: 'POST',
          body: JSON.stringify(data),
        }
      );
      emitTopic('users');
      return res;
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to save profile.',
      };
    }
  }

  try {
    if (!data.id) return { success: false, error: 'User ID is required.' };
    const trimmedName = (data.name || '').trim();
    if (trimmedName.length < 2) {
      return { success: false, error: 'Please provide a valid full name (at least 2 characters).' };
    }
    const cleanPhone = (data.phone || '').replace(/\D/g, '');
    if (cleanPhone.length !== 10) {
      return { success: false, error: 'Please enter a valid 10-digit mobile number.' };
    }
    const resolvedCity = (data.city || data.location || '').trim();
    if (!resolvedCity) return { success: false, error: 'City is required.' };
    const resolvedArea = (data.area || '').trim();
    if (!resolvedArea) return { success: false, error: 'Area / locality is required.' };
    const resolvedRole: UserRole = data.role === 'maid' ? 'maid' : 'customer';

    const userRef = doc(db, 'users', data.id);
    const fullUser: User = {
      id: data.id,
      role: resolvedRole,
      name: trimmedName,
      phone: cleanPhone,
      email: (data.email || '').trim() || undefined,
      photoUrl: data.photoUrl || undefined,
      location: resolvedCity,
      city: resolvedCity,
      area: resolvedArea,
      address: (data.address || '').trim(),
      status: 'active',
      approvalStatus: resolvedRole === 'customer' ? 'approved' : 'pending',
      profileCompleted: true,
      createdAt: data.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await setDoc(userRef, cleanFirestoreData(fullUser), { merge: true });
    if (resolvedRole === 'customer') {
      await setDoc(
        doc(db, 'customers', data.id),
        cleanFirestoreData({
          ...fullUser,
          role: 'customer',
          preferredArea: fullUser.area || undefined,
          totalBookings: 0,
          savedMaids: [],
        }),
        { merge: true }
      ).catch(() => {});
    }
    return { success: true, user: fullUser };
  } catch (err: unknown) {
    return { success: false, error: (err as Error)?.message || 'Failed to save profile.' };
  }
}

export async function saveUserData(user: User): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/users/${encodeURIComponent(user.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(user),
      });
      emitTopic('users');
      return true;
    } catch {
      return false;
    }
  }

  try {
    const userRef = doc(db, 'users', user.id);
    await setDoc(userRef, cleanFirestoreData({ ...user, updatedAt: new Date().toISOString() }), {
      merge: true,
    });
    return true;
  } catch (err) {
    console.error('Error saving user data in Firestore:', err);
    return false;
  }
}

export async function fetchAllCustomers(statusFilter?: ApprovalStatus | 'all'): Promise<Customer[]> {
  if (!isFirebaseConfigured) {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiJson<{ customers: Customer[] }>(`/api/users${qs}`, { cache: 'no-store' });
      return res.customers || [];
    } catch {
      return [];
    }
  }

  try {
    const snap = await getDocs(query(collection(db, 'users'), where('role', '==', 'customer')));
    let list = snap.docs.map((d) => d.data() as Customer);
    if (statusFilter && statusFilter !== 'all') {
      list = list.filter((c) => c.approvalStatus === statusFilter);
    }
    return list;
  } catch (err) {
    console.warn('Error fetching customers from Firestore:', err);
    return [];
  }
}

export function subscribeToAllCustomers(
  callback: (customers: Customer[]) => void,
  statusFilter?: ApprovalStatus | 'all'
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription('users', async () => {
      const list = await fetchAllCustomers(statusFilter);
      callback(list);
    });
  }

  const q = query(collection(db, 'users'), where('role', '==', 'customer'));
  return onSnapshot(
    q,
    (snap) => callback(snap.docs.map((d) => d.data() as Customer)),
    () => callback([])
  );
}

export async function updateCustomerApprovalStatus(
  userId: string,
  approvalStatus: ApprovalStatus,
  reason?: string
): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ approvalStatus, rejectionReason: reason }),
      });
      emitTopic('users');
      emitTopic('notifications');
      return true;
    } catch {
      return false;
    }
  }

  try {
    await updateDoc(
      doc(db, 'users', userId),
      cleanFirestoreData({ approvalStatus, rejectionReason: reason, updatedAt: new Date().toISOString() })
    );
    return true;
  } catch (err) {
    console.error('Error updating customer approval status:', err);
    return false;
  }
}

export async function updateUserStatus(
  userId: string,
  status: 'active' | 'suspended'
): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      emitTopic('users');
      return true;
    } catch {
      return false;
    }
  }

  try {
    await updateDoc(doc(db, 'users', userId), { status, updatedAt: new Date().toISOString() });
    return true;
  } catch (err) {
    console.error('Error updating user status:', err);
    return false;
  }
}

export async function fetchCustomerById(uid: string): Promise<Customer | null> {
  const user = await fetchUserById(uid);
  return user ? (user as unknown as Customer) : null;
}

export async function updateCustomerStatus(
  userId: string,
  status: 'active' | 'suspended'
): Promise<boolean> {
  return updateUserStatus(userId, status);
}

export async function deleteUser(userId: string): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/users/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
      });
      emitTopic('users');
      return true;
    } catch {
      return false;
    }
  }

  try {
    await deleteDoc(doc(db, 'users', userId));
    await deleteDoc(doc(db, 'customers', userId)).catch(() => {});
    return true;
  } catch (err) {
    console.error('Error deleting user from Firestore:', err);
    return false;
  }
}
