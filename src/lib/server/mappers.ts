import type {
  User,
  Customer,
  Maid,
  Booking,
  Payment,
  Notification,
  Review,
  CityConfig,
  LocalityConfig,
  UserRole,
  ApprovalStatus,
  VerificationStatus,
  SelfieStatus,
  BookingStatus,
  PaymentStatus,
  PaymentGateway,
  PricingType,
} from '../types';

function parseJsonArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map(String);
  if (typeof val !== 'string' || !val) return [];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseJsonRecord(val: unknown): Record<string, string> | undefined {
  if (typeof val !== 'string' || !val) return undefined;
  try {
    const parsed = JSON.parse(val);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : undefined;
  } catch {
    return undefined;
  }
}

export function rowToUser(row: Record<string, unknown>): User {
  return {
    id: String(row.id),
    role: String(row.role) as UserRole,
    name: String(row.name || ''),
    phone: String(row.phone || ''),
    email: row.email ? String(row.email) : undefined,
    photoUrl: row.photo_url ? String(row.photo_url) : undefined,
    location: row.location ? String(row.location) : undefined,
    city: row.city ? String(row.city) : undefined,
    area: row.area ? String(row.area) : undefined,
    address: row.address ? String(row.address) : undefined,
    status: (row.status === 'suspended' ? 'suspended' : 'active'),
    approvalStatus: (row.approval_status ? String(row.approval_status) : 'approved') as ApprovalStatus,
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : undefined,
    profileCompleted: Boolean(row.profile_completed),
    createdAt: String(row.created_at),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    fcmToken: row.fcm_token ? String(row.fcm_token) : undefined,
  };
}

export function rowToCustomer(row: Record<string, unknown>): Customer {
  const user = rowToUser(row);
  return {
    ...user,
    role: 'customer',
    preferredArea: row.preferred_area ? String(row.preferred_area) : user.area,
    savedMaids: parseJsonArray(row.saved_maids),
    totalBookings: row.total_bookings != null ? Number(row.total_bookings) : 0,
  };
}

export function rowToMaid(row: Record<string, unknown>, includeSensitive = false): Maid {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name || ''),
    phone: String(row.phone || ''),
    email: row.email ? String(row.email) : undefined,
    gender: (String(row.gender || 'female') as Maid['gender']),
    dateOfBirth: row.date_of_birth ? String(row.date_of_birth) : undefined,
    profilePhoto: row.profile_photo ? String(row.profile_photo) : undefined,
    selfieUrl: includeSensitive && row.selfie_url ? String(row.selfie_url) : undefined,
    verificationStatus: String(row.verification_status || 'not_submitted') as VerificationStatus,
    selfieStatus: String(row.selfie_status || 'not_captured') as SelfieStatus,
    approvalStatus: String(row.approval_status || 'under_review') as ApprovalStatus,
    aadhaarMasked: row.aadhaar_masked ? String(row.aadhaar_masked) : undefined,
    location: String(row.location || ''),
    city: String(row.city || ''),
    area: String(row.area || ''),
    address: row.address ? String(row.address) : undefined,
    pincode: row.pincode ? String(row.pincode) : undefined,
    serviceAreas: parseJsonArray(row.service_areas),
    workRadius: row.work_radius != null ? Number(row.work_radius) : 5,
    qualification: row.qualification ? String(row.qualification) : undefined,
    experience: row.experience != null ? Number(row.experience) : 0,
    services: parseJsonArray(row.services),
    languages: parseJsonArray(row.languages),
    bio: row.bio ? String(row.bio) : undefined,
    hourlyPrice: row.hourly_price != null ? Number(row.hourly_price) : undefined,
    dailyPrice: row.daily_price != null ? Number(row.daily_price) : undefined,
    monthlyPrice: row.monthly_price != null ? Number(row.monthly_price) : undefined,
    availability: (String(row.availability || 'available') as Maid['availability']),
    rating: row.rating != null ? Number(row.rating) : undefined,
    totalRatings: row.total_ratings != null ? Number(row.total_ratings) : 0,
    totalBookings: row.total_bookings != null ? Number(row.total_bookings) : 0,
    completedBookings: row.completed_bookings != null ? Number(row.completed_bookings) : 0,
    profileViews: row.profile_views != null ? Number(row.profile_views) : 0,
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : undefined,
    adminNotes: includeSensitive && row.admin_notes ? String(row.admin_notes) : undefined,
  };
}

export function rowToBooking(row: Record<string, unknown>): Booking {
  return {
    id: String(row.id),
    bookingNumber: String(row.booking_number),
    customerId: String(row.customer_id),
    customerName: String(row.customer_name),
    customerPhone: row.customer_phone ? String(row.customer_phone) : undefined,
    maidId: String(row.maid_id),
    maidName: String(row.maid_name),
    maidPhoto: row.maid_photo ? String(row.maid_photo) : undefined,
    serviceId: String(row.service_id),
    serviceName: String(row.service_name),
    date: String(row.date),
    time: row.time ? String(row.time) : undefined,
    duration: row.duration != null ? Number(row.duration) : 1,
    pricingType: String(row.pricing_type || 'hourly') as PricingType,
    serviceAmount: Number(row.service_amount),
    platformFee: Number(row.platform_fee),
    tax: Number(row.tax || 0),
    discount: Number(row.discount || 0),
    totalAmount: Number(row.total_amount),
    paymentStatus: String(row.payment_status) as PaymentStatus,
    paymentGateway: row.payment_gateway ? (String(row.payment_gateway) as PaymentGateway) : undefined,
    transactionId: row.transaction_id ? String(row.transaction_id) : undefined,
    bookingStatus: String(row.booking_status) as BookingStatus,
    customerAddress: String(row.customer_address),
    customerArea: String(row.customer_area),
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function rowToPayment(row: Record<string, unknown>): Payment {
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    bookingNumber: String(row.booking_number),
    userId: String(row.user_id),
    gateway: String(row.gateway) as PaymentGateway,
    transactionId: row.transaction_id ? String(row.transaction_id) : undefined,
    amount: Number(row.amount),
    status: String(row.status) as PaymentStatus,
    createdAt: String(row.created_at),
  };
}

export function rowToNotification(row: Record<string, unknown>): Notification {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    message: String(row.message),
    type: String(row.type) as Notification['type'],
    read: Boolean(row.read),
    createdAt: String(row.created_at),
    data: parseJsonRecord(row.data),
  };
}

export function rowToReview(row: Record<string, unknown>): Review {
  return {
    id: String(row.id),
    maidId: String(row.maid_id),
    customerId: String(row.customer_id),
    customerName: String(row.customer_name),
    bookingId: row.booking_id ? String(row.booking_id) : undefined,
    rating: Number(row.rating),
    comment: String(row.comment),
    createdAt: String(row.created_at),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

export function rowToCity(row: Record<string, unknown>): CityConfig {
  return {
    id: String(row.id),
    name: String(row.name),
    state: String(row.state),
    isOperational: Boolean(row.is_operational),
    displayOrder: row.display_order != null ? Number(row.display_order) : undefined,
    createdAt: String(row.created_at),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

export function rowToLocality(row: Record<string, unknown>): LocalityConfig {
  return {
    id: String(row.id),
    cityId: row.city_id ? String(row.city_id) : undefined,
    cityName: String(row.city_name),
    name: String(row.name),
    isOperational: Boolean(row.is_operational),
    isCustomLocality: Boolean(row.is_custom_locality),
    status: (row.status ? String(row.status) : 'approved') as LocalityConfig['status'],
    createdAt: String(row.created_at),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}
