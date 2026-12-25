import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  Unsubscribe,
} from 'firebase/firestore';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword } from 'firebase/auth';
import { db, auth, isFirebaseConfigured } from '../firebase/config';
import { Maid, MaidRegistrationForm, FilterState, ApprovalStatus, User } from '../types';
import { maskAadhaar, cleanFirestoreData } from '../utils';
import { uploadDataUrl, uploadFile } from './storageService';
import { apiJson, createSubscription, emitTopic } from '../realtime-bus';

export async function fetchMaidById(maidId: string, trackView = false): Promise<Maid | null> {
  if (!isFirebaseConfigured) {
    try {
      const url = `/api/maids/${encodeURIComponent(maidId)}${trackView ? '?trackView=1' : ''}`;
      const res = await apiJson<{ maid: Maid }>(url, { cache: 'no-store' });
      return res.maid || null;
    } catch {
      return null;
    }
  }

  try {
    const docRef = doc(db, 'maids', maidId);
    const snap = await getDoc(docRef);
    if (snap.exists()) return snap.data() as Maid;
    const altId = maidId.startsWith('maid-') ? maidId.replace('maid-', '') : `maid-${maidId}`;
    const altSnap = await getDoc(doc(db, 'maids', altId));
    if (altSnap.exists()) return altSnap.data() as Maid;
  } catch (err) {
    console.warn('Error fetching maid by ID from Firestore:', err);
  }
  return null;
}

export function subscribeToMaidById(
  maidId: string,
  callback: (maid: Maid | null) => void
): Unsubscribe {
  if (!isFirebaseConfigured) {
    let firstLoad = true;
    return createSubscription(['maids', 'reviews'], async () => {
      const m = await fetchMaidById(maidId, firstLoad);
      firstLoad = false;
      callback(m);
    });
  }

  const docRef = doc(db, 'maids', maidId);
  return onSnapshot(
    docRef,
    async (snap) => {
      if (snap.exists()) {
        callback(snap.data() as Maid);
      } else {
        const altId = maidId.startsWith('maid-') ? maidId.replace('maid-', '') : `maid-${maidId}`;
        const altSnap = await getDoc(doc(db, 'maids', altId)).catch(() => null);
        if (altSnap && altSnap.exists()) callback(altSnap.data() as Maid);
        else callback(null);
      }
    },
    () => callback(null)
  );
}

export async function fetchApprovedMaids(filter?: Partial<FilterState>): Promise<Maid[]> {
  if (!isFirebaseConfigured) {
    try {
      const params = new URLSearchParams();
      if (filter?.area && filter.area !== 'all') params.set('area', filter.area);
      if (filter?.gender && filter.gender !== 'all') params.set('gender', filter.gender);
      if (filter?.service && filter.service !== 'all') params.set('service', filter.service);
      if (filter?.verifiedOnly) params.set('verifiedOnly', 'true');
      const qs = params.toString();
      const res = await apiJson<{ maids: Maid[] }>(`/api/maids${qs ? `?${qs}` : ''}`, {
        cache: 'no-store',
      });
      return res.maids || [];
    } catch {
      return [];
    }
  }

  try {
    const maidsRef = collection(db, 'maids');
    const q = query(maidsRef, where('approvalStatus', '==', 'approved'), where('isActive', '==', true));
    const snap = await getDocs(q);
    let list = snap.docs.map((d) => d.data() as Maid);

    if (filter) {
      if (filter.area && filter.area !== 'all') {
        list = list.filter((m) => m.area === filter.area || m.serviceAreas.includes(filter.area!));
      }
      if (filter.gender && filter.gender !== 'all') {
        list = list.filter((m) => m.gender === filter.gender);
      }
      if (filter.service && filter.service !== 'all') {
        list = list.filter((m) => m.services.includes(filter.service!));
      }
      if (filter.verifiedOnly) {
        list = list.filter((m) => m.verificationStatus === 'verified');
      }
    }
    return list;
  } catch (err) {
    console.warn('Error fetching approved maids from Firestore:', err);
    return [];
  }
}

export function subscribeToApprovedMaids(
  callback: (maids: Maid[]) => void,
  filter?: Partial<FilterState>
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription(['maids', 'reviews'], async () => {
      const list = await fetchApprovedMaids(filter);
      callback(list);
    });
  }

  const maidsRef = collection(db, 'maids');
  const q = query(maidsRef, where('approvalStatus', '==', 'approved'), where('isActive', '==', true));

  return onSnapshot(
    q,
    (snap) => {
      let list = snap.docs.map((d) => d.data() as Maid);
      if (filter) {
        if (filter.area && filter.area !== 'all') {
          list = list.filter((m) => m.area === filter.area || m.serviceAreas.includes(filter.area!));
        }
        if (filter.gender && filter.gender !== 'all') {
          list = list.filter((m) => m.gender === filter.gender);
        }
        if (filter.service && filter.service !== 'all') {
          list = list.filter((m) => m.services.includes(filter.service!));
        }
        if (filter.verifiedOnly) {
          list = list.filter((m) => m.verificationStatus === 'verified');
        }
      }
      callback(list);
    },
    () => callback([])
  );
}

export async function fetchAllMaidsAdmin(statusFilter?: ApprovalStatus | 'all'): Promise<Maid[]> {
  if (!isFirebaseConfigured) {
    try {
      const params = new URLSearchParams({ admin: 'true' });
      if (statusFilter) params.set('status', statusFilter);
      const res = await apiJson<{ maids: Maid[] }>(`/api/maids?${params.toString()}`, {
        cache: 'no-store',
      });
      return res.maids || [];
    } catch {
      return [];
    }
  }

  try {
    const maidsRef = collection(db, 'maids');
    let q = query(maidsRef);
    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'under_review' || statusFilter === 'pending') {
        q = query(maidsRef, where('approvalStatus', 'in', ['under_review', 'pending']));
      } else {
        q = query(maidsRef, where('approvalStatus', '==', statusFilter));
      }
    }
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Maid);
  } catch (err) {
    console.warn('Error fetching admin maids list from Firestore:', err);
    return [];
  }
}

export function subscribeToAllMaidsAdmin(
  callback: (maids: Maid[]) => void,
  statusFilter?: ApprovalStatus | 'all'
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription('maids', async () => {
      const list = await fetchAllMaidsAdmin(statusFilter);
      callback(list);
    });
  }

  const maidsRef = collection(db, 'maids');
  let q = query(maidsRef);
  if (statusFilter && statusFilter !== 'all') {
    if (statusFilter === 'under_review' || statusFilter === 'pending') {
      q = query(maidsRef, where('approvalStatus', 'in', ['under_review', 'pending']));
    } else {
      q = query(maidsRef, where('approvalStatus', '==', statusFilter));
    }
  }

  return onSnapshot(
    q,
    (snap) => callback(snap.docs.map((d) => d.data() as Maid)),
    () => callback([])
  );
}

export async function submitMaidRegistration(
  form: MaidRegistrationForm & { password?: string },
  userId: string
): Promise<{ success: boolean; maidId?: string; userId?: string; user?: User; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const payload = {
        ...form,
        profilePhoto: undefined,
        profilePhotoDataUrl: form.profilePhotoPreview || undefined,
      };
      const res = await apiJson<{
        success: boolean;
        maidId?: string;
        userId?: string;
        user?: User;
        error?: string;
      }>('/api/maids/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      emitTopic('maids');
      emitTopic('notifications');
      emitTopic('users');
      return res;
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Registration failed. Please check your data and retry.',
      };
    }
  }

  try {
    let effectiveUserId = userId;
    if (!effectiveUserId) {
      if (auth.currentUser) {
        effectiveUserId = auth.currentUser.uid;
      } else {
        const cleanPhone = form.phone ? form.phone.replace(/\D/g, '') : `${Date.now()}`;
        const email = form.email || `${cleanPhone}@maideasy.in`;
        const pass = form.password || '';
        try {
          const cred = await signInWithEmailAndPassword(auth, email, pass);
          effectiveUserId = cred.user.uid;
        } catch {
          const cred = await createUserWithEmailAndPassword(auth, email, pass);
          effectiveUserId = cred.user.uid;
        }
      }
    }

    const maidId = `maid-${effectiveUserId}`;
    const maskedAadhaar = form.aadhaarNumber ? maskAadhaar(form.aadhaarNumber) : '';
    let photoUrl =
      form.profilePhotoPreview && !form.profilePhotoPreview.startsWith('data:')
        ? form.profilePhotoPreview
        : undefined;
    let selfieUrl =
      form.selfieDataUrl && !form.selfieDataUrl.startsWith('data:')
        ? form.selfieDataUrl
        : undefined;

    if (form.profilePhoto) {
      try {
        photoUrl = await uploadFile(`maids/${maidId}/profile-photo.jpg`, form.profilePhoto);
      } catch (e) {
        console.error('Storage upload for profilePhoto failed:', e);
        return {
          success: false,
          error: 'Failed to upload profile photo. Please check your connection and try again.',
        };
      }
    }

    if (form.selfieDataUrl && form.selfieDataUrl.startsWith('data:')) {
      try {
        selfieUrl = await uploadDataUrl(`maids/${maidId}/selfie.png`, form.selfieDataUrl);
      } catch (e) {
        console.error('Storage upload for selfieUrl failed:', e);
        return {
          success: false,
          error: 'Failed to upload verification selfie. Please check your connection and try again.',
        };
      }
    }

    const newMaid: Maid = {
      id: maidId,
      userId: effectiveUserId,
      name: form.name,
      phone: form.phone,
      email: form.email || undefined,
      gender: form.gender,
      profilePhoto: photoUrl,
      selfieUrl,
      verificationStatus: selfieUrl ? 'submitted' : 'not_submitted',
      selfieStatus: selfieUrl ? 'verification_pending' : 'not_captured',
      approvalStatus: 'under_review',
      aadhaarMasked: maskedAadhaar,
      location: form.location,
      city: form.city || form.location,
      area: form.area,
      address: form.address,
      pincode: form.pincode,
      serviceAreas:
        form.serviceAreas && form.serviceAreas.length > 0
          ? form.serviceAreas
          : form.area
          ? [form.area]
          : [],
      workRadius: form.workRadius || 5,
      qualification: form.qualification,
      experience: form.experience,
      services: form.services,
      languages: form.languages,
      bio: form.bio,
      hourlyPrice: form.hourlyPrice ? Number(form.hourlyPrice) : undefined,
      dailyPrice: form.dailyPrice ? Number(form.dailyPrice) : undefined,
      monthlyPrice: form.monthlyPrice ? Number(form.monthlyPrice) : undefined,
      availability: 'available',
      rating: undefined,
      totalRatings: 0,
      totalBookings: 0,
      completedBookings: 0,
      profileViews: 0,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await setDoc(doc(db, 'maids', maidId), cleanFirestoreData(newMaid), { merge: true });
    await setDoc(
      doc(db, 'users', effectiveUserId),
      cleanFirestoreData({
        id: effectiveUserId,
        role: 'maid',
        name: form.name,
        phone: form.phone,
        email: form.email || undefined,
        location: form.location,
        city: form.city || form.location,
        area: form.area,
        address: form.address,
        status: 'active',
        approvalStatus: 'under_review',
        profileCompleted: true,
        updatedAt: new Date().toISOString(),
      }),
      { merge: true }
    ).catch(() => {});

    try {
      const { notifyAdminsNewRegistration } = await import('./notificationService');
      await notifyAdminsNewRegistration({
        id: maidId,
        name: form.name,
        role: 'maid',
        phone: form.phone,
        email: form.email || undefined,
      });
    } catch {
      // Non-blocking
    }

    return { success: true, maidId, userId: effectiveUserId };
  } catch (err) {
    console.error('Error submitting maid registration to Firestore:', err);
    return { success: false, error: 'Registration failed. Please check your data and retry.' };
  }
}

export async function updateMaidApprovalStatus(
  maidId: string,
  approvalStatus: ApprovalStatus,
  reason?: string
): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/maids/${encodeURIComponent(maidId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ approvalStatus, reason }),
      });
      emitTopic('maids');
      emitTopic('notifications');
      return true;
    } catch {
      return false;
    }
  }

  try {
    const docRef = doc(db, 'maids', maidId);
    const updates: Partial<Maid> & { rejectionReason?: string } = {
      approvalStatus,
      updatedAt: new Date().toISOString(),
    };
    if (reason) updates.rejectionReason = reason;
    if (approvalStatus === 'approved') {
      updates.verificationStatus = 'verified';
      updates.selfieStatus = 'verified';
      updates.isActive = true;
    } else if (approvalStatus === 'suspended' || approvalStatus === 'rejected') {
      updates.isActive = false;
    }
    await updateDoc(docRef, cleanFirestoreData(updates));
    return true;
  } catch (err) {
    console.error('Error updating maid approval status in Firestore:', err);
    return false;
  }
}

export async function updateMaidProfile(maidId: string, updates: Partial<Maid>): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/maids/${encodeURIComponent(maidId)}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
      emitTopic('maids');
      return true;
    } catch {
      return false;
    }
  }

  try {
    const docRef = doc(db, 'maids', maidId);
    await updateDoc(docRef, cleanFirestoreData({ ...updates, updatedAt: new Date().toISOString() }));
    return true;
  } catch (err) {
    console.error('Error updating maid profile in Firestore:', err);
    return false;
  }
}

export async function deleteMaid(maidId: string): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/maids/${encodeURIComponent(maidId)}`, {
        method: 'DELETE',
      });
      emitTopic('maids');
      return true;
    } catch {
      return false;
    }
  }

  try {
    await deleteDoc(doc(db, 'maids', maidId));
    return true;
  } catch (err) {
    console.error('Error deleting maid from Firestore:', err);
    return false;
  }
}
