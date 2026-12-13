export const STORAGE_KEYS = {
  BOOKINGS: 'meq_bookings',
  CUSTOMERS: 'meq_customers',
  VEHICLES: 'meq_vehicles',
  PAYMENTS: 'meq_payments',
  SETTINGS: 'meq_settings',
} as const;

export const BOOKING_STATUS_CONFIG = {
  enquiry: { label: 'Enquiry', color: 'bg-neutral-700/60 text-neutral-300 border-neutral-600/60' },
  hold: { label: 'Hold', color: 'bg-amber-500/20 text-amber-400 border-amber-500/30' },
  future_booking: { label: 'Future Booking', color: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30' },
  confirmed: { label: 'Confirmed', color: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30' },
  active: { label: 'Active', color: 'bg-blue-500/20 text-blue-400 border-blue-500/30' },
  completed: { label: 'Completed', color: 'bg-neutral-500/20 text-neutral-400 border-neutral-500/30' },
  cancelled: { label: 'Cancelled', color: 'bg-red-500/20 text-red-400 border-red-500/30' },
  pending: { label: 'Pending', color: 'bg-amber-500/20 text-amber-400 border-amber-500/30' },
} as const;

export const PAYMENT_STATUS_CONFIG = {
  unpaid: { label: 'Unpaid', color: 'bg-red-500/15 text-red-400 border-red-500/30' },
  partial: { label: 'Partial', color: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  paid: { label: 'Paid', color: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  refunded: { label: 'Refunded', color: 'bg-neutral-500/20 text-neutral-400 border-neutral-500/30' },
} as const;

export const VEHICLE_STATUS_CONFIG = {
  available: { label: 'Available', color: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' },
  reserved: { label: 'Reserved', color: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30' },
  rented: { label: 'Rented', color: 'bg-blue-500/20 text-blue-400 border-blue-500/30' },
  maintenance: { label: 'Maintenance', color: 'bg-red-500/20 text-red-400 border-red-500/30' },
  inactive: { label: 'Inactive', color: 'bg-gray-500/20 text-gray-400 border-gray-500/30' },
} as const;

export const VERIFICATION_STATUS_CONFIG = {
  verified: { label: 'Verified', color: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' },
  pending: { label: 'Pending', color: 'bg-amber-500/20 text-amber-400 border-amber-500/30' },
  rejected: { label: 'Rejected', color: 'bg-red-500/20 text-red-400 border-red-500/30' },
} as const;

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  bank_transfer: 'Bank Transfer',
  card: 'Card',
  other: 'Other',
};

export const PAYMENT_TYPE_LABELS: Record<string, string> = {
  rental: 'Rental Payment',
  security_deposit: 'Security Deposit',
  refund: 'Refund',
  advance: 'Advance Payment',
  balance: 'Balance Payment',
};

export const VEHICLE_CATEGORIES = ['Scooter', 'Motorcycle', 'Sport', 'Cruiser', 'Electric', 'Car'] as const;
