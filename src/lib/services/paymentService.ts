import { doc, setDoc, getDocs, deleteDoc, collection } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config';
import { Payment, PaymentGateway, PaymentStatus } from '../types';
import { apiJson } from '../realtime-bus';

export interface PaymentConfigStatus {
  razorpayConfigured: boolean;
  phonePeConfigured: boolean;
  razorpayEnabled: boolean;
  phonePeEnabled: boolean;
  cashEnabled: boolean;
}

export async function fetchPaymentConfig(): Promise<PaymentConfigStatus> {
  try {
    return await apiJson<PaymentConfigStatus>('/api/payments/config', { cache: 'no-store' });
  } catch {
    return {
      razorpayConfigured: false,
      phonePeConfigured: false,
      razorpayEnabled: false,
      phonePeEnabled: false,
      cashEnabled: true,
    };
  }
}

export async function recordPaymentTransaction(data: {
  bookingId: string;
  bookingNumber: string;
  userId: string;
  gateway: PaymentGateway;
  transactionId: string;
  amount: number;
  status: PaymentStatus;
}): Promise<{ success: boolean; paymentId?: string; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      return await apiJson<{ success: boolean; paymentId?: string; error?: string }>('/api/payments', {
        method: 'POST',
        body: JSON.stringify(data),
      });
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Payment record creation failed.',
      };
    }
  }

  try {
    const paymentId = `pay-${Date.now()}`;
    const paymentRecord: Payment = {
      id: paymentId,
      ...data,
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'payments', paymentId), paymentRecord);
    return { success: true, paymentId };
  } catch (err) {
    console.error('Error recording payment transaction:', err);
    return { success: false, error: 'Payment record creation failed.' };
  }
}

export async function fetchAllPaymentsAdmin(): Promise<Payment[]> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ payments: Payment[] }>('/api/payments', { cache: 'no-store' });
      return res.payments || [];
    } catch {
      return [];
    }
  }

  try {
    const snap = await getDocs(collection(db, 'payments'));
    return snap.docs.map((d) => d.data() as Payment);
  } catch (err) {
    console.warn('Error fetching payments from Firestore:', err);
    return [];
  }
}

export async function deletePaymentRecord(paymentId: string): Promise<boolean> {
  if (!isFirebaseConfigured) {
    try {
      await apiJson<{ success: boolean }>(`/api/payments/${encodeURIComponent(paymentId)}`, {
        method: 'DELETE',
      });
      return true;
    } catch {
      return false;
    }
  }

  try {
    await deleteDoc(doc(db, 'payments', paymentId));
    return true;
  } catch (err) {
    console.error('Error deleting payment record:', err);
    return false;
  }
}
