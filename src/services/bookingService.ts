import { StorageService } from './storage';
import {
  Booking,
  BookingConflict,
  BookingExtraCharge,
  BookingFormData,
  BookingStatus,
  BookingType,
  PaymentStatus,
} from '../types';
import { STORAGE_KEYS } from '../lib/constants';
import {
  generateId,
  calculateDuration,
  combineDateAndTime,
  normalizeTimeString,
} from '../lib/utils';
import {
  computeBookingFinancials,
  computeExtraChargesTotal,
  computePaymentStatus,
  findVehicleConflict,
  getBookingVehicleIds,
  isBookingBlocking,
} from '../lib/availability';
import { customerService } from './customerService';
import { vehicleService } from './vehicleService';
import { paymentService } from './paymentService';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

const storage = new StorageService<Booking>(STORAGE_KEYS.BOOKINGS);

export class BookingConflictError extends Error {
  conflict: BookingConflict;

  constructor(conflict: BookingConflict, message?: string) {
    super(
      message ||
        `Vehicle ${conflict.vehicleName}${conflict.vehicleRegistration ? ` (${conflict.vehicleRegistration})` : ''} already has a blocking booking (${conflict.bookingId}) with ${conflict.customerName} for these dates.`,
    );
    this.name = 'BookingConflictError';
    this.conflict = conflict;
  }
}

// Per-vehicle async reservation queue so simultaneous reservation calls serialize safely
const vehicleLocks = new Map<string, Promise<unknown>>();

async function withVehicleLocks<T>(vehicleIds: string[], operation: () => Promise<T>): Promise<T> {
  const sortedIds = Array.from(new Set(vehicleIds.filter(Boolean))).sort();
  if (sortedIds.length === 0) {
    return operation();
  }

  const acquire = async (idx: number): Promise<T> => {
    if (idx >= sortedIds.length) {
      return operation();
    }
    const vid = sortedIds[idx];
    const prev = vehicleLocks.get(vid) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.catch(() => undefined).then(() => gate);
    vehicleLocks.set(vid, chained);

    await prev.catch(() => undefined);
    try {
      return await acquire(idx + 1);
    } finally {
      release();
      if (vehicleLocks.get(vid) === chained) {
        vehicleLocks.delete(vid);
      }
    }
  };

  return acquire(0);
}

function normalizeExtraCharges(items?: BookingExtraCharge[]): BookingExtraCharge[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item, idx) => {
      const quantity = Math.max(1, Number(item.quantity) || 1);
      const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
      return {
        id: item.id || `EC-${idx + 1}`,
        name: String(item.name || '').trim(),
        description: item.description ? String(item.description).trim() : undefined,
        quantity,
        unitPrice,
        total: quantity * unitPrice,
      };
    })
    .filter((item) => item.name.length > 0 || item.unitPrice > 0);
}

function normalizeLocalBooking(b: Booking): Booking {
  const extraCharges = Array.isArray(b.extraCharges) ? b.extraCharges : [];
  const extraChargesTotal = b.extraChargesTotal ?? computeExtraChargesTotal(extraCharges);
  const pickupDropCharges = b.pickupDropCharges ?? 0;
  const financials = computeBookingFinancials({
    rentalAmount: b.rentalAmount,
    securityDeposit: b.securityDeposit,
    extraChargesTotal,
    pickupDropCharges,
    advancePayment: b.advancePayment,
  });

  return {
    ...b,
    extraCharges,
    extraChargesTotal: financials.extraChargesTotal,
    pickupDropCharges: financials.pickupDropCharges,
    totalPayable: b.totalPayable ?? financials.totalPayable,
    remainingBalance: b.remainingBalance ?? financials.remainingBalance,
  };
}

function mapBookingFromDb(b: any): Booking {
  const pickupTime = b.pickup_time || '10:00:00';
  const returnTime = b.return_time || '10:00:00';
  const rentalAmount = Number(b.rental_amount || 0);
  const securityDeposit = Number(b.security_deposit || 0);
  const extraCharges = Array.isArray(b.extra_charges_json)
    ? normalizeExtraCharges(b.extra_charges_json)
    : [];
  const extraChargesTotal = Number(
    b.extra_charges_total ?? computeExtraChargesTotal(extraCharges),
  );
  const pickupDropCharges = Number(b.pickup_drop_charges ?? 0);
  const advancePayment = Number(b.advance_payment ?? b.amount_paid ?? 0);
  const computedTotalPayable =
    rentalAmount + securityDeposit + extraChargesTotal + pickupDropCharges;
  const totalPayable =
    b.total_payable != null && Number(b.total_payable) > 0
      ? Number(b.total_payable)
      : computedTotalPayable;
  const remainingBalance = Number(
    b.outstanding_balance ?? Math.max(0, totalPayable - advancePayment),
  );

  const vehiclesArr = Array.isArray(b.vehicles_json) && b.vehicles_json.length > 0
    ? b.vehicles_json
    : undefined;
  const primaryVehicleName = b.vehicles
    ? `${b.vehicles.brand} ${b.vehicles.model}`
    : (vehiclesArr ? vehiclesArr.map((v: any) => v.vehicleName).filter(Boolean).join(', ') : '');

  return {
    id: b.custom_id,
    bookingType: (b.booking_type as BookingType) || 'immediate',
    customerId: b.customers?.custom_id || b.customer_id,
    customerName: b.customers?.name || '',
    customerPhone: b.customers?.phone || '',
    vehicleId: b.vehicles?.custom_id || b.vehicle_id,
    vehicleName: primaryVehicleName,
    vehicleRegistration: b.vehicles?.registration_number,
    vehicles: vehiclesArr,
    branchId: b.branch_id || undefined,
    branchName: b.branches?.name || undefined,
    pickupDate: b.pickup_date,
    pickupTime,
    returnDate: b.return_date,
    returnTime,
    pickupAt: b.pickup_at || undefined,
    returnAt: b.return_at || undefined,
    holdExpiresAt: b.hold_expires_at || undefined,
    rentalDuration: Number(b.rental_duration || 1),
    rentalAmount,
    securityDeposit,
    extraCharges,
    extraChargesTotal,
    pickupDropCharges,
    totalPayable,
    advancePayment,
    remainingBalance,
    paymentStatus: (b.payment_status as PaymentStatus) || computePaymentStatus(totalPayable, advancePayment),
    status: (b.status as BookingStatus) || 'future_booking',
    notes: b.notes || '',
    createdAt: b.created_at,
    updatedAt: b.updated_at,
  };
}

function inferBookingType(data: Pick<BookingFormData, 'bookingType' | 'status' | 'pickupDate' | 'pickupTime'>): BookingType {
  if (data.status === 'future_booking') return 'future';
  if (data.bookingType) return data.bookingType;
  const pickupMs = combineDateAndTime(data.pickupDate, data.pickupTime).getTime();
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  return !Number.isNaN(pickupMs) && pickupMs > endOfToday.getTime() ? 'future' : 'immediate';
}

export const bookingService = {
  async getAll(): Promise<Booking[]> {
    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase
          .from('bookings')
          .select('*, customers(custom_id, name, phone), vehicles(custom_id, brand, model, registration_number), branches(name)')
          .order('created_at', { ascending: false });

        if (!error && data) {
          if (data.length > 0) {
            const localExisting = await storage.getAll();
            const localMap = new Map(localExisting.map((item) => [item.id, item]));
            const mapped: Booking[] = data.map((row: any) => {
              const fromDb = mapBookingFromDb(row);
              const local = localMap.get(fromDb.id);
              return {
                ...fromDb,
                images: local?.images,
                drivingLicensePhoto: local?.drivingLicensePhoto,
                rentalAgreementPhoto: local?.rentalAgreementPhoto,
                odometerReading: local?.odometerReading,
                vehicles: fromDb.vehicles || local?.vehicles,
                extraCharges: fromDb.extraCharges && fromDb.extraCharges.length > 0
                  ? fromDb.extraCharges
                  : local?.extraCharges || [],
              };
            });
            storage.save(mapped);
            return mapped;
          }
          // Keep local records if Supabase returns empty so offline/unsynced local data is not erased
        }
      } catch (err) {
        console.warn('Supabase bookings fetch notice:', err);
      }
    }
    const local = await storage.getAll();
    return local.map(normalizeLocalBooking);
  },

  async getById(id: string): Promise<Booking | undefined> {
    const all = await this.getAll();
    return all.find((b) => b.id === id);
  },

  async getByCustomer(customerId: string): Promise<Booking[]> {
    const all = await this.getAll();
    return all.filter((b) => b.customerId === customerId);
  },

  async getByVehicle(vehicleId: string): Promise<Booking[]> {
    const all = await this.getAll();
    return all.filter(
      (b) => b.vehicleId === vehicleId || Boolean(b.vehicles?.some((v) => v.vehicleId === vehicleId)),
    );
  },

  async getActive(): Promise<Booking[]> {
    const all = await this.getAll();
    return all.filter((b) => b.status === 'active');
  },

  async getUpcomingReturns(): Promise<Booking[]> {
    const today = new Date().toISOString().split('T')[0];
    const limit = new Date(Date.now() + 3 * 86400000).toISOString().split('T')[0];
    const all = await this.getAll();
    return all.filter(
      (b) => (b.status === 'active' || b.status === 'confirmed' || b.status === 'future_booking') && b.returnDate >= today && b.returnDate <= limit,
    );
  },

  /**
   * Returns detailed conflict info if any blocking booking overlaps [pickupDate+pickupTime, returnDate+returnTime].
   */
  async checkOverlapDetails(
    vehicleId: string,
    pickupDate: string,
    pickupTime: string,
    returnDate: string,
    returnTime: string,
    excludeBookingId?: string,
  ): Promise<BookingConflict | null> {
    const [allBookings, allVehicles] = await Promise.all([
      this.getAll(),
      vehicleService.getAll(),
    ]);
    return findVehicleConflict(
      vehicleId,
      pickupDate,
      pickupTime || '10:00',
      returnDate,
      returnTime || '10:00',
      allBookings,
      allVehicles,
      excludeBookingId,
    );
  },

  async checkOverlap(
    vehicleId: string,
    pickupDate: string,
    returnDate: string,
    excludeBookingId?: string,
    pickupTime = '10:00',
    returnTime = '10:00',
  ): Promise<boolean> {
    const conflict = await this.checkOverlapDetails(
      vehicleId,
      pickupDate,
      pickupTime,
      returnDate,
      returnTime,
      excludeBookingId,
    );
    return Boolean(conflict);
  },

  async create(data: BookingFormData): Promise<Booking> {
    const vehicleItems = (data.vehicles && data.vehicles.length > 0)
      ? data.vehicles
      : (data.vehicleId ? [{ vehicleId: data.vehicleId, vehicleName: '', odometerReading: data.odometerReading }] : []);

    if (vehicleItems.length === 0) {
      throw new Error('Please select at least one vehicle.');
    }

    const vehicleIds = vehicleItems.map((v) => v.vehicleId);

    return withVehicleLocks(vehicleIds, async () => {
      const [customer, allBookings, allVehicles] = await Promise.all([
        customerService.getById(data.customerId),
        this.getAll(),
        vehicleService.getAll(),
      ]);

      const initialStatus: BookingStatus = data.status || 'future_booking';
      const pickupTimeNorm = normalizeTimeString(data.pickupTime);
      const returnTimeNorm = normalizeTimeString(data.returnTime);
      const pickupAtIso = combineDateAndTime(data.pickupDate, pickupTimeNorm).toISOString();
      const returnAtIso = combineDateAndTime(data.returnDate, returnTimeNorm).toISOString();

      if (new Date(returnAtIso).getTime() <= new Date(pickupAtIso).getTime()) {
        throw new Error('Return date and time must be later than pickup date and time.');
      }

      const candidateBlocking = isBookingBlocking({
        status: initialStatus,
        holdExpiresAt: data.holdExpiresAt,
      });

      // Validate vehicle operational status & overlap against blocking bookings
      for (const vItem of vehicleItems) {
        const v = allVehicles.find((item) => item.id === vItem.vehicleId);
        if (v && (v.status === 'maintenance' || v.status === 'inactive')) {
          throw new Error(`Vehicle ${v.brand} ${v.model} (${v.registrationNumber}) is in ${v.status} and cannot be booked.`);
        }

        if (candidateBlocking) {
          const conflict = findVehicleConflict(
            vItem.vehicleId,
            data.pickupDate,
            pickupTimeNorm,
            data.returnDate,
            returnTimeNorm,
            allBookings,
            allVehicles,
          );
          if (conflict) {
            throw new BookingConflictError(conflict);
          }
        }
      }

      const duration = calculateDuration(data.pickupDate, data.returnDate);
      const extraCharges = normalizeExtraCharges(data.extraCharges);
      const extraChargesTotal =
        data.extraCharges !== undefined
          ? computeExtraChargesTotal(extraCharges)
          : Math.max(0, Number(data.extraChargesTotal) || 0);
      const pickupDropCharges = Math.max(0, Number(data.pickupDropCharges) || 0);
      const financials = computeBookingFinancials({
        rentalAmount: data.rentalAmount,
        securityDeposit: data.securityDeposit,
        extraChargesTotal,
        pickupDropCharges,
        advancePayment: data.advancePayment,
      });
      const bookingType = inferBookingType(data);
      const paymentStatus =
        data.paymentStatus || computePaymentStatus(financials.totalPayable, financials.advancePayment);

      const images = data.images || [
        ...(data.drivingLicensePhoto ? [data.drivingLicensePhoto] : []),
        ...(data.rentalAgreementPhoto ? [data.rentalAgreementPhoto] : []),
      ];

      const primaryVehicleId = vehicleItems[0]?.vehicleId || data.vehicleId || '';
      const primaryVehicle = allVehicles.find((v) => v.id === primaryVehicleId);
      const combinedVehicleName =
        vehicleItems
          .map((v) => {
            if (v.vehicleName) return v.vehicleName;
            const found = allVehicles.find((item) => item.id === v.vehicleId);
            return found ? `${found.brand} ${found.model}` : v.vehicleId;
          })
          .filter(Boolean)
          .join(', ') || primaryVehicleId;

      const customId = data.id?.trim();
      if (customId) {
        const existing = allBookings.find((b) => b.id === customId);
        if (existing) {
          throw new Error(`Booking ID "${customId}" already exists. Please enter a unique ID or leave blank to auto-generate.`);
        }
      }

      const nowIso = new Date().toISOString();
      const booking: Booking = {
        id: customId || generateId('BK'),
        bookingType,
        customerId: data.customerId,
        customerName: customer?.name || '',
        customerPhone: customer?.phone || '',
        vehicleId: primaryVehicleId,
        vehicleName: combinedVehicleName,
        vehicleRegistration: primaryVehicle?.registrationNumber,
        vehicles: vehicleItems.map((vi) => {
          const found = allVehicles.find((v) => v.id === vi.vehicleId);
          return {
            ...vi,
            vehicleName: vi.vehicleName || (found ? `${found.brand} ${found.model}` : vi.vehicleId),
          };
        }),
        branchId: data.branchId || primaryVehicle?.branchId,
        branchName: data.branchName || primaryVehicle?.branchName,
        odometerReading: vehicleItems[0]?.odometerReading ?? data.odometerReading ?? 0,
        pickupDate: data.pickupDate,
        pickupTime: data.pickupTime || '10:00',
        returnDate: data.returnDate,
        returnTime: data.returnTime || '10:00',
        pickupAt: pickupAtIso,
        returnAt: returnAtIso,
        holdExpiresAt: initialStatus === 'hold' ? data.holdExpiresAt : undefined,
        rentalDuration: duration,
        rentalAmount: financials.rentalAmount,
        securityDeposit: financials.securityDeposit,
        extraCharges,
        extraChargesTotal: financials.extraChargesTotal,
        pickupDropCharges: financials.pickupDropCharges,
        totalPayable: financials.totalPayable,
        advancePayment: financials.advancePayment,
        remainingBalance: financials.remainingBalance,
        paymentStatus,
        status: initialStatus,
        notes: data.notes,
        images,
        drivingLicensePhoto: data.drivingLicensePhoto || images[0],
        rentalAgreementPhoto: data.rentalAgreementPhoto || images[1],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Attempt atomic DB-side reservation first when Supabase is configured
      if (isSupabaseConfigured) {
        try {
          const { data: rpcResult, error: rpcError } = await supabase.rpc('reserve_vehicle_atomic', {
            p_custom_id: booking.id,
            p_customer_custom_id: booking.customerId,
            p_vehicle_custom_id: booking.vehicleId,
            p_vehicle_custom_ids: vehicleIds,
            p_booking_type: booking.bookingType,
            p_pickup_date: booking.pickupDate,
            p_pickup_time: pickupTimeNorm,
            p_return_date: booking.returnDate,
            p_return_time: returnTimeNorm,
            p_pickup_at: pickupAtIso,
            p_return_at: returnAtIso,
            p_hold_expires_at: booking.holdExpiresAt || null,
            p_rental_duration: booking.rentalDuration,
            p_rental_amount: booking.rentalAmount,
            p_security_deposit: booking.securityDeposit,
            p_advance_payment: booking.advancePayment,
            p_outstanding_balance: booking.remainingBalance,
            p_payment_status: booking.paymentStatus,
            p_status: booking.status,
            p_vehicles_json: booking.vehicles || null,
            p_notes: booking.notes || null,
            p_exclude_custom_id: null,
            p_extra_charges_json: booking.extraCharges || null,
            p_extra_charges_total: booking.extraChargesTotal,
            p_pickup_drop_charges: booking.pickupDropCharges,
            p_total_payable: booking.totalPayable,
          });

          if (!rpcError && rpcResult) {
            if (rpcResult.ok === false) {
              if (rpcResult.conflict) {
                const c = rpcResult.conflict;
                throw new BookingConflictError({
                  booking: {
                    ...booking,
                    id: c.bookingId,
                    customerId: c.customerId,
                    customerName: c.customerName,
                    customerPhone: c.customerPhone,
                    vehicleId: c.vehicleId,
                    vehicleName: c.vehicleName,
                    vehicleRegistration: c.vehicleRegistration,
                    pickupDate: c.pickupDate,
                    pickupTime: c.pickupTime,
                    returnDate: c.returnDate,
                    returnTime: c.returnTime,
                    status: c.status,
                  },
                  bookingId: c.bookingId,
                  vehicleId: c.vehicleId,
                  vehicleName: c.vehicleName,
                  vehicleRegistration: c.vehicleRegistration,
                  customerId: c.customerId,
                  customerName: c.customerName,
                  customerPhone: c.customerPhone,
                  pickupDate: c.pickupDate,
                  pickupTime: c.pickupTime,
                  returnDate: c.returnDate,
                  returnTime: c.returnTime,
                  status: c.status,
                });
              }
              if (rpcResult.error) {
                throw new Error(rpcResult.error);
              }
            }
          } else if (rpcError) {
            // Fallback to standard insert if RPC function isn't installed in Supabase yet
            const { data: dbCustomer } = await supabase.from('customers').select('id').eq('custom_id', booking.customerId).single();
            const { data: dbVehicle } = await supabase.from('vehicles').select('id').eq('custom_id', booking.vehicleId).single();

            if (dbCustomer && dbVehicle) {
              const corePayload = {
                custom_id: booking.id,
                customer_id: dbCustomer.id,
                vehicle_id: dbVehicle.id,
                booking_type: booking.bookingType,
                pickup_date: booking.pickupDate,
                pickup_time: pickupTimeNorm,
                return_date: booking.returnDate,
                return_time: returnTimeNorm,
                pickup_at: pickupAtIso,
                return_at: returnAtIso,
                hold_expires_at: booking.holdExpiresAt || null,
                rental_duration: booking.rentalDuration,
                rental_amount: booking.rentalAmount,
                security_deposit: booking.securityDeposit,
                advance_payment: booking.advancePayment,
                amount_paid: booking.advancePayment,
                outstanding_balance: booking.remainingBalance,
                payment_status: booking.paymentStatus,
                status: booking.status,
                vehicles_json: booking.vehicles || null,
                notes: booking.notes || null,
                created_at: booking.createdAt,
                updated_at: booking.updatedAt,
              };
              const { error: insertErr } = await supabase.from('bookings').insert({
                ...corePayload,
                extra_charges_json: booking.extraCharges || null,
                extra_charges_total: booking.extraChargesTotal,
                pickup_drop_charges: booking.pickupDropCharges,
                total_payable: booking.totalPayable,
              });
              if (insertErr) {
                await supabase.from('bookings').insert(corePayload);
              }
            }
          }
        } catch (err) {
          if (err instanceof BookingConflictError) throw err;
          console.warn('Supabase booking insert notice:', err);
        }
      }

      const saved = await storage.create(booking);

      // Vehicle Inventory Integration:
      // Only active rentals set global vehicle status to 'rented'.
      // Future reservations (confirmed/hold/enquiry) do NOT mark the vehicle globally unavailable today.
      if (initialStatus === 'active') {
        for (const vItem of vehicleItems) {
          await vehicleService.updateStatus(vItem.vehicleId, 'rented');
        }
      }

      // Auto-record initial advance payment (without double-adding to booking.advancePayment)
      if (data.advancePayment > 0) {
        await paymentService.create(
          {
            customerId: data.customerId,
            bookingId: saved.id,
            amount: data.advancePayment,
            paymentMethod: 'upi',
            transactionReference: `ADV-${saved.id}`,
            paymentDate: data.pickupDate || new Date().toISOString().split('T')[0],
            paymentType: 'advance',
            notes: `Advance payment for booking ${saved.id}`,
          },
          { skipBookingBalanceSync: true },
        );
      }

      return saved;
    });
  },

  async update(id: string, data: Partial<BookingFormData>): Promise<Booking | undefined> {
    const existing = await this.getById(id);
    if (!existing) return undefined;

    const vehicleItems = data.vehicles || existing.vehicles || (
      existing.vehicleId ? [{ vehicleId: existing.vehicleId, vehicleName: existing.vehicleName, odometerReading: existing.odometerReading }] : []
    );
    const vehicleIds = Array.from(
      new Set([
        ...getBookingVehicleIds(existing),
        ...vehicleItems.map((v) => v.vehicleId).filter(Boolean),
      ]),
    );

    return withVehicleLocks(vehicleIds, async () => {
      const [allBookings, allVehicles] = await Promise.all([
        this.getAll(),
        vehicleService.getAll(),
      ]);

      const pickupDate = data.pickupDate || existing.pickupDate;
      const pickupTime = data.pickupTime || existing.pickupTime;
      const returnDate = data.returnDate || existing.returnDate;
      const returnTime = data.returnTime || existing.returnTime;
      const pickupTimeNorm = normalizeTimeString(pickupTime);
      const returnTimeNorm = normalizeTimeString(returnTime);
      const pickupAtIso = combineDateAndTime(pickupDate, pickupTimeNorm).toISOString();
      const returnAtIso = combineDateAndTime(returnDate, returnTimeNorm).toISOString();

      if (new Date(returnAtIso).getTime() <= new Date(pickupAtIso).getTime()) {
        throw new Error('Return date and time must be later than pickup date and time.');
      }

      const newStatus = data.status || existing.status;
      const newHoldExpiresAt = data.holdExpiresAt !== undefined ? data.holdExpiresAt : existing.holdExpiresAt;
      const candidateBlocking = isBookingBlocking({
        status: newStatus,
        holdExpiresAt: newHoldExpiresAt,
      });

      const needsConflictCheck =
        candidateBlocking &&
        (data.vehicles !== undefined ||
          data.vehicleId !== undefined ||
          data.pickupDate !== undefined ||
          data.pickupTime !== undefined ||
          data.returnDate !== undefined ||
          data.returnTime !== undefined ||
          data.status !== undefined ||
          data.holdExpiresAt !== undefined);

      if (needsConflictCheck) {
        for (const vItem of vehicleItems) {
          const v = allVehicles.find((item) => item.id === vItem.vehicleId);
          if (v && (v.status === 'maintenance' || v.status === 'inactive')) {
            throw new Error(`Vehicle ${v.brand} ${v.model} (${v.registrationNumber}) is in ${v.status} and cannot be reserved.`);
          }

          const conflict = findVehicleConflict(
            vItem.vehicleId,
            pickupDate,
            pickupTimeNorm,
            returnDate,
            returnTimeNorm,
            allBookings,
            allVehicles,
            id,
          );
          if (conflict) {
            throw new BookingConflictError(conflict);
          }
        }
      }

      const rentalAmount = data.rentalAmount ?? existing.rentalAmount;
      const securityDeposit = data.securityDeposit ?? existing.securityDeposit;
      const extraCharges =
        data.extraCharges !== undefined
          ? normalizeExtraCharges(data.extraCharges)
          : (existing.extraCharges || []);
      const extraChargesTotal =
        data.extraCharges !== undefined
          ? computeExtraChargesTotal(extraCharges)
          : (data.extraChargesTotal ?? existing.extraChargesTotal ?? computeExtraChargesTotal(extraCharges));
      const pickupDropCharges = data.pickupDropCharges ?? existing.pickupDropCharges ?? 0;
      const advancePayment = data.advancePayment ?? existing.advancePayment;
      const duration = calculateDuration(pickupDate, returnDate);
      const financials = computeBookingFinancials({
        rentalAmount,
        securityDeposit,
        extraChargesTotal,
        pickupDropCharges,
        advancePayment,
      });
      const paymentStatus =
        data.paymentStatus ||
        computePaymentStatus(financials.totalPayable, financials.advancePayment, existing.paymentStatus);
      const bookingType = data.bookingType || (newStatus === 'future_booking' ? 'future' : existing.bookingType) || inferBookingType({ bookingType: existing.bookingType, status: newStatus, pickupDate, pickupTime });

      const customer = data.customerId ? await customerService.getById(data.customerId) : undefined;
      const primaryVehicleId = vehicleItems[0]?.vehicleId || data.vehicleId || existing.vehicleId;
      const primaryVehicle = allVehicles.find((v) => v.id === primaryVehicleId);
      const combinedVehicleName = vehicleItems.map((v) => v.vehicleName).filter(Boolean).join(', ') || existing.vehicleName;

      const updatedFields: Partial<Booking> = {
        ...data,
        bookingType,
        customerName: customer ? customer.name : existing.customerName,
        customerPhone: customer ? customer.phone : existing.customerPhone,
        vehicleId: primaryVehicleId,
        vehicleName: combinedVehicleName,
        vehicleRegistration: primaryVehicle?.registrationNumber || existing.vehicleRegistration,
        vehicles: vehicleItems,
        pickupDate,
        pickupTime,
        returnDate,
        returnTime,
        pickupAt: pickupAtIso,
        returnAt: returnAtIso,
        holdExpiresAt: newStatus === 'hold' ? newHoldExpiresAt : undefined,
        rentalDuration: duration,
        rentalAmount: financials.rentalAmount,
        securityDeposit: financials.securityDeposit,
        extraCharges,
        extraChargesTotal: financials.extraChargesTotal,
        pickupDropCharges: financials.pickupDropCharges,
        totalPayable: financials.totalPayable,
        advancePayment: financials.advancePayment,
        remainingBalance: financials.remainingBalance,
        paymentStatus,
        status: newStatus,
        images: data.images !== undefined ? data.images : existing.images,
        updatedAt: new Date().toISOString(),
      };

      const updated = await storage.update(id, updatedFields);

      if (isSupabaseConfigured) {
        try {
          const corePayload: Record<string, any> = {
            updated_at: updatedFields.updatedAt,
            booking_type: bookingType,
            pickup_date: pickupDate,
            pickup_time: pickupTimeNorm,
            return_date: returnDate,
            return_time: returnTimeNorm,
            pickup_at: pickupAtIso,
            return_at: returnAtIso,
            hold_expires_at: newStatus === 'hold' ? (newHoldExpiresAt || null) : null,
            rental_duration: duration,
            rental_amount: financials.rentalAmount,
            security_deposit: financials.securityDeposit,
            advance_payment: financials.advancePayment,
            amount_paid: financials.advancePayment,
            outstanding_balance: financials.remainingBalance,
            payment_status: paymentStatus,
            status: newStatus,
            vehicles_json: vehicleItems,
          };
          if (data.notes !== undefined) corePayload.notes = data.notes;
          const { error: updateErr } = await supabase
            .from('bookings')
            .update({
              ...corePayload,
              extra_charges_json: extraCharges,
              extra_charges_total: financials.extraChargesTotal,
              pickup_drop_charges: financials.pickupDropCharges,
              total_payable: financials.totalPayable,
            })
            .eq('custom_id', id);
          if (updateErr) {
            await supabase.from('bookings').update(corePayload).eq('custom_id', id);
          }
        } catch (err) {
          console.warn('Supabase booking update notice:', err);
        }
      }

      // Sync vehicle global status strictly for active rentals vs completed/cancelled
      if (newStatus === 'active') {
        for (const vItem of vehicleItems) {
          await vehicleService.updateStatus(vItem.vehicleId, 'rented');
        }
      } else if (newStatus === 'completed' || newStatus === 'cancelled') {
        for (const vItem of vehicleItems) {
          const v = allVehicles.find((item) => item.id === vItem.vehicleId);
          if (v && (v.status === 'maintenance' || v.status === 'inactive')) continue;
          const otherActive = allBookings.filter(
            (b) =>
              b.id !== id &&
              (b.vehicleId === vItem.vehicleId || Boolean(b.vehicles?.some((bv) => bv.vehicleId === vItem.vehicleId))) &&
              b.status === 'active',
          );
          if (otherActive.length === 0) {
            await vehicleService.updateStatus(vItem.vehicleId, 'available');
          }
        }
      }

      return updated;
    });
  },

  async cancel(id: string): Promise<Booking | undefined> {
    return this.update(id, { status: 'cancelled' });
  },

  async search(query: string): Promise<Booking[]> {
    const all = await this.getAll();
    const q = query.toLowerCase();
    return all.filter(
      (b) =>
        b.id.toLowerCase().includes(q) ||
        b.customerName.toLowerCase().includes(q) ||
        b.customerPhone.includes(q) ||
        b.vehicleName.toLowerCase().includes(q),
    );
  },
};
