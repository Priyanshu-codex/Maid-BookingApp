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
import { db, isFirebaseConfigured } from '../firebase/config';
import { Booking, BookingStatus, PaymentStatus } from '../types';
import { generateBookingNumber, cleanFirestoreData } from '../utils';
import { fetchAppSettings } from './settingsService';
import { apiJson, createSubscription, emitTopic } from '../realtime-bus';

export async function checkBookingSlotConflict(
  maidId: string,
  date: string,
  time?: string
): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      const params = new URLSearchParams({ maidId, date });
      if (time) params.set('time', time);
      const res = await apiJson<{ conflict: boolean }>(
        `/api/bookings/check-conflict?${params.toString()}`,
        { cache: 'no-store' }
      );
      return res.conflict;
    } catch {
      return false;
    }
  }

  try {
    if (!maidId || !date) return false;
    const ref = collection(db, 'bookings');
    const q = query(ref, where('maidId', '==', maidId), where('date', '==', date));
    const snap = await getDocs(q);
    const activeBookings = snap.docs
      .map((d) => d.data() as Booking)
      .filter((b) =>
        ['pending', 'awaiting_maid', 'confirmed', 'paid', 'in_progress'].includes(b.bookingStatus)
      );
    if (!time) return activeBookings.length > 0;
    return activeBookings.some((b) => b.time === time);
  } catch (err) {
    console.warn('Error checking booking conflict in Firestore:', err);
    return false;
  }
}

export async function createBooking(
  data: Omit<Booking, 'id' | 'bookingNumber' | 'createdAt' | 'updatedAt' | 'platformFee' | 'totalAmount'>
): Promise<{ success: boolean; bookingId?: string; bookingNumber?: string; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{
        success: boolean;
        bookingId?: string;
        bookingNumber?: string;
        error?: string;
      }>('/api/bookings', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      emitTopic('bookings');
      emitTopic('notifications');
      emitTopic('maids');
      return res;
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to create booking. Please try again.',
      };
    }
  }

  try {
    const isConflicted = await checkBookingSlotConflict(data.maidId, data.date, data.time);
    if (isConflicted) {
      return {
        success: false,
        error: 'The selected maid is already booked for this date and time slot. Please choose another slot.',
      };
    }

    const appSettings = await fetchAppSettings();
    const platformFeePercent = appSettings.pricing.platformFeePercent ?? 5;
    const taxPercent = appSettings.pricing.taxPercent ?? 0;
    const bookingId = `bk-${Date.now()}`;
    const bookingNumber = generateBookingNumber();
    const platformFee = Math.round(data.serviceAmount * (platformFeePercent / 100));
    const tax = Math.round(data.serviceAmount * (taxPercent / 100));
    const totalAmount = data.serviceAmount + platformFee + tax - (data.discount || 0);

    const booking: Booking = {
      ...data,
      id: bookingId,
      bookingNumber,
      platformFee,
      tax,
      totalAmount,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await setDoc(doc(db, 'bookings', bookingId), cleanFirestoreData(booking));

    // Send booking notifications to customer and maid (non-blocking)
    try {
      const { sendAppNotification } = await import('./notificationService');
      const maidUserId = data.maidId.startsWith('maid-') ? data.maidId.slice(5) : data.maidId;
      await Promise.all([
        sendAppNotification({
          userId: data.customerId,
          title: booking.bookingStatus === 'confirmed' ? 'Booking Confirmed!' : 'Booking Request Sent!',
          message: `Your booking #${bookingNumber} for ${data.serviceName} on ${data.date} with ${data.maidName} has been placed.`,
          type: 'booking',
          data: { link: `/bookings/${bookingId}`, bookingId },
        }),
        sendAppNotification({
          userId: maidUserId,
          title: 'New Booking Request',
          message: `New booking request #${bookingNumber} from ${data.customerName} for ${data.serviceName} on ${data.date}.`,
          type: 'booking',
          data: { link: `/maid/bookings/${bookingId}`, bookingId },
        }),
      ]);
    } catch {
      // Non-blocking notification failure
    }

    return { success: true, bookingId, bookingNumber };
  } catch (err) {
    console.error('Error creating booking in Firestore:', err);
    return { success: false, error: 'Failed to create booking. Please try again.' };
  }
}

export async function fetchBookingById(bookingId: string): Promise<Booking | null> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ booking: Booking }>(`/api/bookings/${encodeURIComponent(bookingId)}`, {
        cache: 'no-store',
      });
      return res.booking || null;
    } catch {
      return null;
    }
  }

  try {
    const snap = await getDoc(doc(db, 'bookings', bookingId));
    if (snap.exists()) return snap.data() as Booking;
  } catch (err) {
    console.warn('Error fetching booking by ID from Firestore:', err);
  }
  return null;
}

export function subscribeToBookingById(
  bookingId: string,
  callback: (booking: Booking | null) => void
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription('bookings', async () => {
      const b = await fetchBookingById(bookingId);
      callback(b);
    });
  }

  return onSnapshot(
    doc(db, 'bookings', bookingId),
    (snap) => callback(snap.exists() ? (snap.data() as Booking) : null),
    () => callback(null)
  );
}

export async function fetchCustomerBookings(customerId: string): Promise<Booking[]> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ bookings: Booking[] }>(
        `/api/bookings?customerId=${encodeURIComponent(customerId)}`,
        { cache: 'no-store' }
      );
      return res.bookings || [];
    } catch {
      return [];
    }
  }

  try {
    const snap = await getDocs(query(collection(db, 'bookings'), where('customerId', '==', customerId)));
    return snap.docs.map((d) => d.data() as Booking);
  } catch (err) {
    console.warn('Error fetching customer bookings from Firestore:', err);
    return [];
  }
}

export function subscribeToCustomerBookings(
  customerId: string,
  callback: (bookings: Booking[]) => void
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription('bookings', async () => {
      const list = await fetchCustomerBookings(customerId);
      callback(list);
    });
  }

  const q = query(collection(db, 'bookings'), where('customerId', '==', customerId));
  return onSnapshot(
    q,
    (snap) => callback(snap.docs.map((d) => d.data() as Booking)),
    () => callback([])
  );
}

export async function fetchMaidBookings(maidId: string): Promise<Booking[]> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ bookings: Booking[] }>(
        `/api/bookings?scope=maid&maidId=${encodeURIComponent(maidId)}`,
        { cache: 'no-store' }
      );
      return res.bookings || [];
    } catch {
      return [];
    }
  }

  try {
    const ids = [maidId, maidId.startsWith('maid-') ? maidId.replace('maid-', '') : `maid-${maidId}`];
    const snap = await getDocs(query(collection(db, 'bookings'), where('maidId', 'in', ids)));
    return snap.docs.map((d) => d.data() as Booking);
  } catch (err) {
    console.warn('Error fetching maid bookings from Firestore:', err);
    return [];
  }
}

export function subscribeToMaidBookings(
  maidId: string,
  callback: (bookings: Booking[]) => void
): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription('bookings', async () => {
      const list = await fetchMaidBookings(maidId);
      callback(list);
    });
  }

  const ids = [maidId, maidId.startsWith('maid-') ? maidId.replace('maid-', '') : `maid-${maidId}`];
  const q = query(collection(db, 'bookings'), where('maidId', 'in', ids));
  return onSnapshot(
    q,
    (snap) => callback(snap.docs.map((d) => d.data() as Booking)),
    () => callback([])
  );
}

export async function fetchAllBookingsAdmin(): Promise<Booking[]> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ bookings: Booking[] }>('/api/bookings?scope=admin', {
        cache: 'no-store',
      });
      return res.bookings || [];
    } catch {
      return [];
    }
  }

  try {
    const snap = await getDocs(collection(db, 'bookings'));
    return snap.docs.map((d) => d.data() as Booking);
  } catch (err) {
    console.warn('Error fetching all admin bookings from Firestore:', err);
    return [];
  }
}

export function subscribeToAllBookingsAdmin(callback: (bookings: Booking[]) => void): Unsubscribe {
  if (!isFirebaseConfigured) {
    return createSubscription('bookings', async () => {
      const list = await fetchAllBookingsAdmin();
      callback(list);
    });
  }

  return onSnapshot(
    collection(db, 'bookings'),
    (snap) => callback(snap.docs.map((d) => d.data() as Booking)),
    () => callback([])
  );
}

export async function updateBookingStatus(
  bookingId: string,
  bookingStatus: BookingStatus,
  paymentStatus?: PaymentStatus
): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/bookings/${encodeURIComponent(bookingId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ bookingStatus, paymentStatus }),
      });
      emitTopic('bookings');
      emitTopic('notifications');
      emitTopic('maids');
      return true;
    } catch {
      return false;
    }
  }

  try {
    const updates: Partial<Booking> = {
      bookingStatus,
      updatedAt: new Date().toISOString(),
    };
    if (paymentStatus) updates.paymentStatus = paymentStatus;
    await updateDoc(doc(db, 'bookings', bookingId), cleanFirestoreData(updates));
    return true;
  } catch (err) {
    console.error('Error updating booking status in Firestore:', err);
    return false;
  }
}

export async function deleteBooking(bookingId: string): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/bookings/${encodeURIComponent(bookingId)}`, {
        method: 'DELETE',
      });
      emitTopic('bookings');
      return true;
    } catch {
      return false;
    }
  }

  try {
    await deleteDoc(doc(db, 'bookings', bookingId));
    return true;
  } catch (err) {
    console.error('Error deleting booking from Firestore:', err);
    return false;
  }
}
