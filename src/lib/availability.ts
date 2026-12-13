import {
  Booking,
  BookingConflict,
  BookingExtraCharge,
  BookingStatus,
  OperationalAlert,
  PaymentStatus,
  Vehicle,
} from '../types';
import { combineDateAndTime, formatDateTime, isTimestampOverlap } from './utils';

/**
 * Returns pickup timestamp in ms using pickupAt if present, else pickupDate + pickupTime.
 */
export function getBookingPickupMs(booking: Pick<Booking, 'pickupDate' | 'pickupTime' | 'pickupAt'>): number {
  if (booking.pickupAt) {
    const parsed = new Date(booking.pickupAt).getTime();
    if (!Number.isNaN(parsed)) return parsed;
  }
  return combineDateAndTime(booking.pickupDate, booking.pickupTime).getTime();
}

/**
 * Returns return timestamp in ms using returnAt if present, else returnDate + returnTime.
 */
export function getBookingReturnMs(booking: Pick<Booking, 'returnDate' | 'returnTime' | 'returnAt'>): number {
  if (booking.returnAt) {
    const parsed = new Date(booking.returnAt).getTime();
    if (!Number.isNaN(parsed)) return parsed;
  }
  return combineDateAndTime(booking.returnDate, booking.returnTime).getTime();
}

/**
 * Returns true when a temporary hold has passed its expiry timestamp.
 */
export function isHoldExpired(booking: Pick<Booking, 'status' | 'holdExpiresAt'>, nowMs = Date.now()): boolean {
  if (booking.status !== 'hold') return false;
  if (!booking.holdExpiresAt) return false;
  const exp = new Date(booking.holdExpiresAt).getTime();
  return !Number.isNaN(exp) && exp <= nowMs;
}

/**
 * Availability blocking rules:
 * - enquiry / pending: does NOT block
 * - hold: blocks temporarily until holdExpiresAt expires
 * - future_booking / confirmed: blocks for the entire period
 * - active: blocks (currently on road)
 * - completed / cancelled: does NOT block
 */
export function isBookingBlocking(
  booking: Pick<Booking, 'status' | 'holdExpiresAt'>,
  nowMs = Date.now(),
): boolean {
  const status: BookingStatus = booking.status;
  if (status === 'confirmed' || status === 'future_booking' || status === 'active') return true;
  if (status === 'hold') return !isHoldExpired(booking, nowMs);
  return false;
}

/**
 * Returns true if the booking is a future reservation (status === 'future_booking', explicitly typed future, or future-dated).
 */
export function isFutureBooking(booking: Booking, nowMs = Date.now()): boolean {
  if (booking.status === 'completed' || booking.status === 'cancelled' || booking.status === 'active') {
    return false;
  }
  if (booking.status === 'future_booking' || booking.bookingType === 'future') return true;
  const pickupMs = getBookingPickupMs(booking);
  const todayStart = new Date(nowMs);
  todayStart.setHours(23, 59, 59, 999);
  return !Number.isNaN(pickupMs) && pickupMs > todayStart.getTime();
}

export function computeExtraChargesTotal(
  items?: Pick<BookingExtraCharge, 'quantity' | 'unitPrice' | 'total'>[],
): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  return items.reduce((sum, item) => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const lineTotal =
      item.unitPrice !== undefined ? qty * unitPrice : Math.max(0, Number(item.total) || 0);
    return sum + lineTotal;
  }, 0);
}

export function computeBookingFinancials(params: {
  rentalAmount: number;
  securityDeposit: number;
  extraChargesTotal?: number;
  pickupDropCharges?: number;
  advancePayment?: number;
}) {
  const rentalAmount = Math.max(0, Number(params.rentalAmount) || 0);
  const securityDeposit = Math.max(0, Number(params.securityDeposit) || 0);
  const extraChargesTotal = Math.max(0, Number(params.extraChargesTotal) || 0);
  const pickupDropCharges = Math.max(0, Number(params.pickupDropCharges) || 0);
  const advancePayment = Math.max(0, Number(params.advancePayment) || 0);

  const totalPayable = rentalAmount + securityDeposit + extraChargesTotal + pickupDropCharges;
  const remainingBalance = Math.max(0, totalPayable - advancePayment);

  return {
    rentalAmount,
    securityDeposit,
    extraChargesTotal,
    pickupDropCharges,
    totalPayable,
    advancePayment,
    remainingBalance,
  };
}

export function computePaymentStatus(
  totalAmount: number,
  advancePayment: number,
  explicitStatus?: PaymentStatus,
): PaymentStatus {
  if (explicitStatus === 'refunded') return 'refunded';
  if (totalAmount <= 0) {
    return advancePayment > 0 ? 'paid' : 'unpaid';
  }
  if (advancePayment >= totalAmount) return 'paid';
  if (advancePayment > 0) return 'partial';
  return 'unpaid';
}

export function bookingIncludesVehicle(booking: Booking, vehicleId: string): boolean {
  if (booking.vehicleId === vehicleId) return true;
  return Boolean(booking.vehicles?.some((v) => v.vehicleId === vehicleId));
}

export function getBookingVehicleIds(booking: Booking): string[] {
  if (booking.vehicles && booking.vehicles.length > 0) {
    return booking.vehicles.map((v) => v.vehicleId).filter(Boolean);
  }
  return booking.vehicleId ? [booking.vehicleId] : [];
}

/**
 * Checks whether a single vehicle has an overlapping blocking booking for [pickupDate+Time, returnDate+Time].
 * Uses strict interval intersection:
 * existing.pickup_at < new.return_at AND existing.return_at > new.pickup_at
 */
export function findVehicleConflict(
  vehicleId: string,
  pickupDate: string,
  pickupTime: string,
  returnDate: string,
  returnTime: string,
  bookings: Booking[],
  vehicles: Vehicle[] = [],
  excludeBookingId?: string,
  nowMs = Date.now(),
): BookingConflict | null {
  const newPickupMs = combineDateAndTime(pickupDate, pickupTime).getTime();
  const newReturnMs = combineDateAndTime(returnDate, returnTime).getTime();

  if (Number.isNaN(newPickupMs) || Number.isNaN(newReturnMs)) return null;

  const vehicleObj = vehicles.find((v) => v.id === vehicleId);
  const vehicleLabel = vehicleObj ? `${vehicleObj.brand} ${vehicleObj.model}` : vehicleId;

  for (const b of bookings) {
    if (excludeBookingId && b.id === excludeBookingId) continue;
    if (!bookingIncludesVehicle(b, vehicleId)) continue;
    if (!isBookingBlocking(b, nowMs)) continue;

    const existingPickupMs = getBookingPickupMs(b);
    const existingReturnMs = getBookingReturnMs(b);

    if (isTimestampOverlap(existingPickupMs, existingReturnMs, newPickupMs, newReturnMs)) {
      return {
        booking: b,
        bookingId: b.id,
        vehicleId,
        vehicleName: vehicleLabel,
        vehicleRegistration: vehicleObj?.registrationNumber || b.vehicleRegistration,
        customerId: b.customerId,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        pickupDate: b.pickupDate,
        pickupTime: b.pickupTime,
        returnDate: b.returnDate,
        returnTime: b.returnTime,
        status: b.status,
      };
    }
  }

  return null;
}

export interface VehiclePeriodAvailability {
  available: boolean;
  reason?: 'maintenance' | 'inactive' | 'conflict';
  conflict?: BookingConflict;
}

/**
 * Evaluates vehicle availability for a specific rental window without relying on a global "reserved" lock.
 * Maintenance and Inactive vehicles remain unbookable across all periods.
 */
export function getVehicleAvailabilityForPeriod(
  vehicle: Vehicle,
  pickupDate: string,
  pickupTime: string,
  returnDate: string,
  returnTime: string,
  bookings: Booking[],
  excludeBookingId?: string,
  nowMs = Date.now(),
): VehiclePeriodAvailability {
  if (vehicle.status === 'maintenance') {
    return { available: false, reason: 'maintenance' };
  }
  if (vehicle.status === 'inactive') {
    return { available: false, reason: 'inactive' };
  }

  const conflict = findVehicleConflict(
    vehicle.id,
    pickupDate,
    pickupTime,
    returnDate,
    returnTime,
    bookings,
    [vehicle],
    excludeBookingId,
    nowMs,
  );

  if (conflict) {
    return { available: false, reason: 'conflict', conflict };
  }

  return { available: true };
}

export interface VehicleLiveSummary {
  effectiveStatus: Vehicle['status'];
  activeBooking?: Booking;
  nextReservation?: Booking;
  upcomingReservationsCount: number;
}

/**
 * Computes a vehicle's real-time operational state for TODAY while keeping future reservations visible separately.
 * A future booking does NOT make the vehicle globally unavailable today.
 */
export function getVehicleLiveSummary(
  vehicle: Vehicle,
  bookings: Booking[],
  nowMs = Date.now(),
): VehicleLiveSummary {
  const vehicleBookings = bookings.filter((b) => bookingIncludesVehicle(b, vehicle.id) && isBookingBlocking(b, nowMs));

  const activeBooking = vehicleBookings.find((b) => {
    if (b.status === 'active') return true;
    const pMs = getBookingPickupMs(b);
    const rMs = getBookingReturnMs(b);
    return pMs <= nowMs && rMs >= nowMs;
  });

  const futureReservations = vehicleBookings
    .filter((b) => b.id !== activeBooking?.id && getBookingPickupMs(b) > nowMs)
    .sort((a, b) => getBookingPickupMs(a) - getBookingPickupMs(b));

  if (vehicle.status === 'maintenance' || vehicle.status === 'inactive') {
    return {
      effectiveStatus: vehicle.status,
      activeBooking,
      nextReservation: futureReservations[0],
      upcomingReservationsCount: futureReservations.length,
    };
  }

  let effectiveStatus: Vehicle['status'] = 'available';
  if (activeBooking) {
    effectiveStatus = activeBooking.status === 'active' ? 'rented' : 'reserved';
  }

  return {
    effectiveStatus,
    activeBooking,
    nextReservation: futureReservations[0],
    upcomingReservationsCount: futureReservations.length,
  };
}

/**
 * Scans bookings and vehicles to generate operational alerts:
 * - Upcoming pickups (next 48h)
 * - Upcoming returns (next 48h or overdue)
 * - Temporary holds expiring (within 24h or expired)
 * - Future booking conflicts
 * - Vehicles requiring preparation before handover (pickup within 24h)
 */
export function generateOperationalAlerts(
  bookings: Booking[],
  vehicles: Vehicle[],
  nowMs = Date.now(),
): OperationalAlert[] {
  const alerts: OperationalAlert[] = [];
  const next24h = nowMs + 24 * 3600 * 1000;
  const next48h = nowMs + 48 * 3600 * 1000;

  for (const b of bookings) {
    const pickupMs = getBookingPickupMs(b);
    const returnMs = getBookingReturnMs(b);

    // 1. Upcoming pickups (next 48h for confirmed, future_booking, or active hold)
    if (
      (b.status === 'confirmed' ||
        b.status === 'future_booking' ||
        (b.status === 'hold' && !isHoldExpired(b, nowMs))) &&
      pickupMs >= nowMs &&
      pickupMs <= next48h
    ) {
      const isWithin24h = pickupMs <= next24h;
      alerts.push({
        id: `pickup-${b.id}`,
        type: 'pickup_due',
        severity: isWithin24h ? 'warning' : 'info',
        title: isWithin24h ? 'Pickup Due Within 24h' : 'Upcoming Vehicle Pickup',
        message: `${b.customerName} picks up ${b.vehicleName} on ${formatDateTime(b.pickupDate, b.pickupTime)}.`,
        bookingId: b.id,
        vehicleId: b.vehicleId,
        timestamp: b.pickupAt || combineDateAndTime(b.pickupDate, b.pickupTime).toISOString(),
      });
    }

    // 2. Vehicle preparation required before handover (pickup within 24h)
    if ((b.status === 'confirmed' || b.status === 'future_booking') && pickupMs >= nowMs && pickupMs <= next24h) {
      const vIds = getBookingVehicleIds(b);
      for (const vId of vIds) {
        const vObj = vehicles.find((v) => v.id === vId);
        const isCurrentlyBusy = vObj && (vObj.status === 'maintenance' || vObj.status === 'rented');
        alerts.push({
          id: `prep-${b.id}-${vId}`,
          type: 'vehicle_prep',
          severity: isCurrentlyBusy ? 'alert' : 'info',
          title: isCurrentlyBusy ? 'Urgent: Vehicle Prep & Handover Check' : 'Vehicle Preparation Needed',
          message: isCurrentlyBusy
            ? `${vObj?.brand} ${vObj?.model} (${vObj?.registrationNumber}) is currently ${vObj?.status} but scheduled for ${b.customerName} at ${formatDateTime(b.pickupDate, b.pickupTime)}.`
            : `Prepare ${vObj ? `${vObj.brand} ${vObj.model} (${vObj.registrationNumber})` : b.vehicleName} for handover to ${b.customerName} at ${formatDateTime(b.pickupDate, b.pickupTime)}.`,
          bookingId: b.id,
          vehicleId: vId,
          timestamp: b.pickupAt || combineDateAndTime(b.pickupDate, b.pickupTime).toISOString(),
        });
      }
    }

    // 3. Upcoming or overdue returns
    if (b.status === 'active' || b.status === 'confirmed' || b.status === 'future_booking') {
      if (returnMs < nowMs && b.status === 'active') {
        alerts.push({
          id: `ret-overdue-${b.id}`,
          type: 'return_due',
          severity: 'alert',
          title: 'Overdue Vehicle Return',
          message: `${b.customerName} (${b.vehicleName}) was scheduled to return on ${formatDateTime(b.returnDate, b.returnTime)}.`,
          bookingId: b.id,
          vehicleId: b.vehicleId,
          timestamp: b.returnAt || combineDateAndTime(b.returnDate, b.returnTime).toISOString(),
        });
      } else if (returnMs >= nowMs && returnMs <= next48h) {
        const within24h = returnMs <= next24h;
        alerts.push({
          id: `ret-${b.id}`,
          type: 'return_due',
          severity: within24h ? 'warning' : 'info',
          title: within24h ? 'Return Due Within 24h' : 'Upcoming Vehicle Return',
          message: `${b.customerName} returns ${b.vehicleName} on ${formatDateTime(b.returnDate, b.returnTime)}.`,
          bookingId: b.id,
          vehicleId: b.vehicleId,
          timestamp: b.returnAt || combineDateAndTime(b.returnDate, b.returnTime).toISOString(),
        });
      }
    }

    // 4. Temporary holds expiring or expired
    if (b.status === 'hold' && b.holdExpiresAt) {
      const expMs = new Date(b.holdExpiresAt).getTime();
      if (!Number.isNaN(expMs)) {
        if (expMs <= nowMs) {
          alerts.push({
            id: `hold-exp-${b.id}`,
            type: 'hold_expiring',
            severity: 'warning',
            title: 'Temporary Hold Expired',
            message: `Hold on ${b.vehicleName} for ${b.customerName} (${b.id}) has expired — vehicle availability is released.`,
            bookingId: b.id,
            vehicleId: b.vehicleId,
            timestamp: b.holdExpiresAt,
          });
        } else if (expMs <= next24h) {
          alerts.push({
            id: `hold-soon-${b.id}`,
            type: 'hold_expiring',
            severity: 'warning',
            title: 'Temporary Hold Expiring Soon',
            message: `Hold on ${b.vehicleName} for ${b.customerName} expires on ${new Date(expMs).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}.`,
            bookingId: b.id,
            vehicleId: b.vehicleId,
            timestamp: b.holdExpiresAt,
          });
        }
      }
    }
  }

  // 5. Future booking conflicts across blocking bookings
  const blocking = bookings.filter((b) => isBookingBlocking(b, nowMs));
  const seenPairs = new Set<string>();

  for (let i = 0; i < blocking.length; i++) {
    for (let j = i + 1; j < blocking.length; j++) {
      const a = blocking[i];
      const b = blocking[j];
      const aVehicles = getBookingVehicleIds(a);
      const bVehicles = getBookingVehicleIds(b);
      const sharedVehicleId = aVehicles.find((vid) => bVehicles.includes(vid));
      if (!sharedVehicleId) continue;

      if (
        isTimestampOverlap(
          getBookingPickupMs(a),
          getBookingReturnMs(a),
          getBookingPickupMs(b),
          getBookingReturnMs(b),
        )
      ) {
        const pairKey = [a.id, b.id, sharedVehicleId].sort().join(':');
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const vObj = vehicles.find((v) => v.id === sharedVehicleId);
        const vLabel = vObj ? `${vObj.brand} ${vObj.model}` : sharedVehicleId;
        alerts.push({
          id: `conflict-${pairKey}`,
          type: 'booking_conflict',
          severity: 'alert',
          title: `Booking Conflict Detected (${vLabel})`,
          message: `Bookings ${a.id} (${a.customerName}) and ${b.id} (${b.customerName}) overlap for ${vLabel}.`,
          bookingId: a.id,
          vehicleId: sharedVehicleId,
          timestamp: a.pickupAt || a.createdAt,
        });
      }
    }
  }

  return alerts;
}
