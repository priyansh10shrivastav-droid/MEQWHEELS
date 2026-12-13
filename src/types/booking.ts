export type FormBookingStatus = 'future_booking' | 'active' | 'completed';

export type LegacyBookingStatus =
  | 'enquiry'
  | 'hold'
  | 'confirmed'
  | 'cancelled'
  | 'pending';

export type BookingStatus = FormBookingStatus | LegacyBookingStatus;

export type BookingType = 'immediate' | 'future';

export type PaymentStatus = 'unpaid' | 'partial' | 'paid' | 'refunded';

export interface BookingExtraCharge {
  id: string;
  name: string;
  description?: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface BookingVehicleItem {
  vehicleId: string;
  vehicleName: string;
  odometerReading?: number;
  rentalPrice?: number;
  securityDeposit?: number;
}

export interface Booking {
  id: string;
  bookingType?: BookingType;
  customerId: string;
  customerName: string;
  customerPhone: string;
  vehicleId: string;
  vehicleName: string;
  vehicleRegistration?: string;
  vehicles?: BookingVehicleItem[];
  branchId?: string;
  branchName?: string;
  odometerReading?: number;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  pickupAt?: string;
  returnAt?: string;
  rentalDuration: number;
  rentalAmount: number;
  securityDeposit: number;
  extraCharges?: BookingExtraCharge[];
  extraChargesTotal: number;
  pickupDropCharges: number;
  totalPayable: number;
  advancePayment: number;
  remainingBalance: number;
  paymentStatus?: PaymentStatus;
  status: BookingStatus;
  holdExpiresAt?: string;
  notes: string;
  images?: string[];
  drivingLicensePhoto?: string;
  rentalAgreementPhoto?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BookingFormData {
  id?: string;
  bookingType?: BookingType;
  customerId: string;
  vehicleId?: string;
  vehicles?: BookingVehicleItem[];
  branchId?: string;
  branchName?: string;
  odometerReading?: number;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  rentalAmount: number;
  securityDeposit: number;
  extraCharges?: BookingExtraCharge[];
  extraChargesTotal?: number;
  pickupDropCharges?: number;
  totalPayable?: number;
  advancePayment: number;
  paymentStatus?: PaymentStatus;
  status?: BookingStatus;
  holdExpiresAt?: string;
  notes: string;
  images?: string[];
  drivingLicensePhoto?: string;
  rentalAgreementPhoto?: string;
}

export interface BookingConflict {
  booking: Booking;
  bookingId: string;
  vehicleId: string;
  vehicleName: string;
  vehicleRegistration?: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  status: BookingStatus;
}

export interface OperationalAlert {
  id: string;
  type: 'pickup_due' | 'return_due' | 'hold_expiring' | 'booking_conflict' | 'vehicle_prep';
  severity: 'info' | 'warning' | 'alert';
  title: string;
  message: string;
  bookingId?: string;
  vehicleId?: string;
  timestamp: string;
}
