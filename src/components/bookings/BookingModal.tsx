import React, { useEffect, useState, useMemo, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Booking,
  BookingConflict,
  BookingExtraCharge,
  BookingFormData,
  BookingStatus,
  BookingVehicleItem,
  Customer,
  CustomerFormData,
  FormBookingStatus,
  Vehicle,
} from '../../types';
import { VEHICLE_CATEGORIES } from '../../lib/constants';
import { bookingService, BookingConflictError } from '../../services/bookingService';
import { customerService } from '../../services/customerService';
import {
  computeBookingFinancials,
  computeExtraChargesTotal,
  findVehicleConflict,
  getVehicleAvailabilityForPeriod,
  isBookingBlocking,
} from '../../lib/availability';
import { Modal } from '../ui/Modal';
import { Input, Select } from '../ui/Input';
import { Button } from '../ui/Button';
import { CustomerModal } from '../customers/CustomerModal';
import { ConflictWarningModal } from './ConflictWarningModal';
import {
  addDaysLocalDate,
  calculateDuration,
  cn,
  combineDateAndTime,
  compressImage,
  formatCurrency,
  formatDateTime,
  generateId,
  getTodayLocalDate,
} from '../../lib/utils';
import {
  AlertCircle,
  Bike,
  Calendar,
  Camera,
  CheckCircle2,
  CreditCard,
  Eye,
  FileText,
  Package,
  Plus,
  ShieldCheck,
  Trash2,
  Truck,
  UserPlus,
} from 'lucide-react';

const bookingSchema = z
  .object({
    id: z.string().optional(),
    customerId: z.string().optional(),
    pickupDate: z.string().min(1, 'Pickup date is required'),
    pickupTime: z.string().min(1, 'Pickup time is required'),
    returnDate: z.string().min(1, 'Return date is required'),
    returnTime: z.string().min(1, 'Return time is required'),
    rentalAmount: z.number().min(0, 'Rental amount must be non-negative'),
    securityDeposit: z.number().min(0, 'Security deposit must be non-negative'),
    pickupDropCharges: z.number().min(0, 'Pickup & drop charges must be non-negative'),
    advancePayment: z.number().min(0, 'Advance payment must be non-negative'),
    status: z.enum(
      ['future_booking', 'active', 'completed'],
      { message: 'Please select a booking status' },
    ),
    notes: z.string().optional(),
  })
  .refine(
    (data) => {
      if (!data.pickupDate || !data.returnDate) return true;
      const p = combineDateAndTime(data.pickupDate, data.pickupTime).getTime();
      const r = combineDateAndTime(data.returnDate, data.returnTime).getTime();
      if (Number.isNaN(p) || Number.isNaN(r)) return true;
      return r > p;
    },
    {
      message: 'Return date & time must be later than pickup date & time',
      path: ['returnDate'],
    },
  );

type FormValues = z.infer<typeof bookingSchema>;

interface BookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: BookingFormData) => Promise<void>;
  booking?: Booking | null;
  customers: Customer[];
  vehicles: Vehicle[];
  bookings?: Booking[];
  initialCustomerId?: string;
  initialVehicleId?: string;
  initialPickupDate?: string;
  onCreateCustomer?: (data: CustomerFormData) => Promise<Customer>;
  onCustomerCreated?: () => Promise<void>;
  onViewExistingBooking?: (booking: Booking) => void;
}

function mapInitialFormStatus(status?: BookingStatus): FormBookingStatus {
  if (status === 'active') return 'active';
  if (status === 'completed') return 'completed';
  return 'future_booking';
}

export const BookingModal: React.FC<BookingModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  booking,
  customers,
  vehicles,
  bookings: propBookings,
  initialCustomerId,
  initialVehicleId,
  initialPickupDate,
  onCreateCustomer,
  onCustomerCreated,
  onViewExistingBooking,
}) => {
  const [overlapError, setOverlapError] = useState<string | null>(null);
  const [vehicleError, setVehicleError] = useState<string | null>(null);
  const [extraChargesError, setExtraChargesError] = useState<string | null>(null);
  const [vehicleCategoryFilter, setVehicleCategoryFilter] = useState<string>('all');
  const [customerMode, setCustomerMode] = useState<'existing' | 'new'>('existing');
  const [isNewCustomerModalOpen, setIsNewCustomerModalOpen] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);
  const [selectedVehicles, setSelectedVehicles] = useState<{ vehicleId: string; odometerReading: number }[]>([]);
  const [extraCharges, setExtraCharges] = useState<BookingExtraCharge[]>([]);
  const [allBookings, setAllBookings] = useState<Booking[]>(propBookings || []);

  // Conflict Warning Modal state
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [activeConflict, setActiveConflict] = useState<BookingConflict | null>(null);
  const lastShownConflictKeyRef = useRef<string | null>(null);
  const pickupDateRef = useRef<HTMLInputElement | null>(null);
  const vehicleSectionRef = useRef<HTMLDivElement | null>(null);

  const [newCustomerData, setNewCustomerData] = useState({
    id: '',
    name: '',
    phone: '',
    alternatePhone: '',
    address: '',
  });

  const [newCustomerErrors, setNewCustomerErrors] = useState<{
    id?: string;
    name?: string;
    phone?: string;
    alternatePhone?: string;
    address?: string;
  }>({});

  // Sync bookings cache whenever modal opens or parent bookings update
  useEffect(() => {
    if (propBookings) {
      setAllBookings(propBookings);
    } else if (isOpen) {
      bookingService.getAll().then(setAllBookings).catch(() => {});
    }
  }, [propBookings, isOpen]);

  // Filter out maintenance and inactive vehicles (unless editing existing booking for that vehicle)
  const bookableVehicles = useMemo(() => {
    return vehicles.filter(
      (v) =>
        (v.status !== 'maintenance' && v.status !== 'inactive') ||
        (booking && (booking.vehicles?.some((bv) => bv.vehicleId === v.id) || booking.vehicleId === v.id)),
    );
  }, [vehicles, booking]);

  // Category-filtered vehicles (always keep already-chosen vehicles visible in dropdown)
  const categoryFilteredVehicles = useMemo(() => {
    if (vehicleCategoryFilter === 'all') return bookableVehicles;
    const chosen = new Set(selectedVehicles.map((s) => s.vehicleId));
    return bookableVehicles.filter((v) => v.category === vehicleCategoryFilter || chosen.has(v.id));
  }, [bookableVehicles, vehicleCategoryFilter, selectedVehicles]);

  const todayStr = getTodayLocalDate();
  const tomorrowStr = addDaysLocalDate(todayStr, 1);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(bookingSchema),
    defaultValues: {
      id: '',
      customerId: initialCustomerId || '',
      pickupDate: todayStr,
      pickupTime: '10:00',
      returnDate: tomorrowStr,
      returnTime: '10:00',
      rentalAmount: 0,
      securityDeposit: 1000,
      pickupDropCharges: 0,
      advancePayment: 0,
      status: 'future_booking',
      notes: '',
    },
  });

  const pickupDate = watch('pickupDate');
  const pickupTime = watch('pickupTime');
  const returnDate = watch('returnDate');
  const returnTime = watch('returnTime');
  const rentalAmount = watch('rentalAmount') || 0;
  const securityDeposit = watch('securityDeposit') || 0;
  const pickupDropCharges = watch('pickupDropCharges') || 0;
  const advancePayment = watch('advancePayment') || 0;
  const status = watch('status');

  const selectedCustomerObj = useMemo(
    () => customers.find((c) => c.id === watch('customerId')),
    [customers, watch('customerId')],
  );

  // Dynamic duration calculation
  const durationDays = useMemo(() => {
    return calculateDuration(pickupDate, returnDate);
  }, [pickupDate, returnDate]);

  const extraChargesTotal = useMemo(
    () => computeExtraChargesTotal(extraCharges),
    [extraCharges],
  );

  const financials = useMemo(
    () =>
      computeBookingFinancials({
        rentalAmount: Number(rentalAmount) || 0,
        securityDeposit: Number(securityDeposit) || 0,
        extraChargesTotal,
        pickupDropCharges: Number(pickupDropCharges) || 0,
        advancePayment: Number(advancePayment) || 0,
      }),
    [rentalAmount, securityDeposit, extraChargesTotal, pickupDropCharges, advancePayment],
  );

  const { totalPayable, remainingBalance } = financials;

  // Helper to recalculate rental amount and security deposit based on vehicles and duration
  const recalculateAmounts = (
    slots: { vehicleId: string; odometerReading: number }[],
    days: number,
  ) => {
    let totalDailyRent = 0;
    let totalDeposit = 0;
    for (const slot of slots) {
      if (slot.vehicleId) {
        const v = vehicles.find((item) => item.id === slot.vehicleId);
        if (v) {
          totalDailyRent += v.rentalPrice;
          totalDeposit += v.securityDeposit;
        }
      }
    }
    const calcRent = totalDailyRent * Math.max(1, days);
    setValue('rentalAmount', calcRent);
    setValue('securityDeposit', totalDeposit);
  };

  // Initialize or reset form ONLY when modal opens or booking target changes
  useEffect(() => {
    if (!isOpen) return;

    setOverlapError(null);
    setVehicleError(null);
    setExtraChargesError(null);
    setActiveConflict(null);
    setConflictModalOpen(false);
    lastShownConflictKeyRef.current = null;
    setVehicleCategoryFilter('all');
    setCustomerMode('existing');
    setNewCustomerData({
      id: '',
      name: '',
      phone: '',
      alternatePhone: '',
      address: '',
    });
    setNewCustomerErrors({});

    if (booking) {
      const existingImages = booking.images || [
        ...(booking.drivingLicensePhoto ? [booking.drivingLicensePhoto] : []),
        ...(booking.rentalAgreementPhoto ? [booking.rentalAgreementPhoto] : []),
      ];
      setImages(existingImages);
      setExtraCharges(
        Array.isArray(booking.extraCharges)
          ? booking.extraCharges.map((item, idx) => ({
              ...item,
              id: item.id || `EC-${idx + 1}`,
            }))
          : [],
      );

      if (booking.vehicles && booking.vehicles.length > 0) {
        setSelectedVehicles(
          booking.vehicles.map((bv) => ({
            vehicleId: bv.vehicleId,
            odometerReading: bv.odometerReading ?? 0,
          })),
        );
      } else if (booking.vehicleId) {
        setSelectedVehicles([
          {
            vehicleId: booking.vehicleId,
            odometerReading: booking.odometerReading ?? 0,
          },
        ]);
      } else {
        setSelectedVehicles([{ vehicleId: '', odometerReading: 0 }]);
      }

      reset({
        id: booking.id,
        customerId: booking.customerId,
        pickupDate: booking.pickupDate,
        pickupTime: (booking.pickupTime || '10:00').substring(0, 5),
        returnDate: booking.returnDate,
        returnTime: (booking.returnTime || '10:00').substring(0, 5),
        rentalAmount: booking.rentalAmount,
        securityDeposit: booking.securityDeposit,
        pickupDropCharges: booking.pickupDropCharges ?? 0,
        advancePayment: booking.advancePayment,
        status: mapInitialFormStatus(booking.status),
        notes: booking.notes || '',
      });
    } else {
      setImages([]);
      setExtraCharges([]);

      const startDate = initialPickupDate || todayStr;
      const endDate = addDaysLocalDate(startDate, 1);

      const preferredVehicle = initialVehicleId
        ? bookableVehicles.find((v) => v.id === initialVehicleId)
        : bookableVehicles[0];

      const defaultVehicleId = preferredVehicle?.id ?? '';
      const initialSlots = defaultVehicleId
        ? [{ vehicleId: defaultVehicleId, odometerReading: 0 }]
        : [{ vehicleId: '', odometerReading: 0 }];
      setSelectedVehicles(initialSlots);

      const defaultDaily = preferredVehicle?.rentalPrice || 500;
      const defaultDeposit = preferredVehicle?.securityDeposit || 1000;
      reset({
        id: '',
        customerId: initialCustomerId || (customers[0]?.id ?? ''),
        pickupDate: startDate,
        pickupTime: '10:00',
        returnDate: endDate,
        returnTime: '10:00',
        rentalAmount: defaultDaily,
        securityDeposit: defaultDeposit,
        pickupDropCharges: 0,
        advancePayment: 0,
        status: 'future_booking',
        notes: '',
      });
    }
  }, [isOpen, booking?.id]);

  // Automatic real-time vehicle availability & conflict detection
  const liveConflict = useMemo(() => {
    if (!isOpen || !pickupDate || !returnDate) return null;

    if (!isBookingBlocking({ status: status as BookingStatus })) {
      return null;
    }

    const pMs = combineDateAndTime(pickupDate, pickupTime).getTime();
    const rMs = combineDateAndTime(returnDate, returnTime).getTime();
    if (Number.isNaN(pMs) || Number.isNaN(rMs) || rMs <= pMs) return null;

    for (const slot of selectedVehicles) {
      if (!slot.vehicleId) continue;
      const conflict = findVehicleConflict(
        slot.vehicleId,
        pickupDate,
        pickupTime || '10:00',
        returnDate,
        returnTime || '10:00',
        allBookings,
        vehicles,
        booking ? booking.id : undefined,
      );
      if (conflict) return conflict;
    }
    return null;
  }, [
    isOpen,
    selectedVehicles,
    pickupDate,
    pickupTime,
    returnDate,
    returnTime,
    status,
    allBookings,
    vehicles,
    booking,
  ]);

  // Automatically surface ConflictWarningModal whenever a new conflict occurs
  useEffect(() => {
    if (!liveConflict) {
      lastShownConflictKeyRef.current = null;
      setActiveConflict(null);
      return;
    }

    const conflictKey = `${liveConflict.bookingId}|${liveConflict.vehicleId}|${pickupDate}|${pickupTime}|${returnDate}|${returnTime}|${status}`;
    setActiveConflict(liveConflict);
    setOverlapError(
      `${liveConflict.vehicleName} is already reserved by ${liveConflict.customerName} (${liveConflict.bookingId}) from ${formatDateTime(liveConflict.pickupDate, liveConflict.pickupTime)} to ${formatDateTime(liveConflict.returnDate, liveConflict.returnTime)}.`,
    );

    if (lastShownConflictKeyRef.current !== conflictKey) {
      lastShownConflictKeyRef.current = conflictKey;
      setConflictModalOpen(true);
    }
  }, [liveConflict, pickupDate, pickupTime, returnDate, returnTime, status]);

  const handleDateChange = (nextPickup?: string, nextReturn?: string) => {
    setOverlapError(null);
    const p = nextPickup ?? pickupDate;
    const r = nextReturn ?? returnDate;
    if (!booking && p && r) {
      const days = calculateDuration(p, r);
      recalculateAmounts(selectedVehicles, days);
    }
  };

  const handleSlotVehicleChange = (index: number, newVehicleId: string) => {
    setOverlapError(null);
    setVehicleError(null);
    lastShownConflictKeyRef.current = null;
    const updated = [...selectedVehicles];
    updated[index] = { ...updated[index], vehicleId: newVehicleId };
    setSelectedVehicles(updated);
    if (!booking) {
      recalculateAmounts(updated, durationDays);
    }
  };

  const handleSlotOdometerChange = (index: number, reading: number) => {
    const updated = [...selectedVehicles];
    updated[index] = { ...updated[index], odometerReading: Math.max(0, reading) };
    setSelectedVehicles(updated);
  };

  const handleAddSlot = () => {
    setOverlapError(null);
    setVehicleError(null);
    const existingIds = new Set(selectedVehicles.map((s) => s.vehicleId));
    const available = bookableVehicles.find(
      (v) =>
        !existingIds.has(v.id) &&
        getVehicleAvailabilityForPeriod(
          v,
          pickupDate,
          pickupTime || '10:00',
          returnDate,
          returnTime || '10:00',
          allBookings,
          booking?.id,
        ).available,
    );
    const fallback = bookableVehicles.find((v) => !existingIds.has(v.id));
    const newVehicleId = available ? available.id : (fallback?.id || '');
    const updated = [...selectedVehicles, { vehicleId: newVehicleId, odometerReading: 0 }];
    setSelectedVehicles(updated);
    if (!booking) {
      recalculateAmounts(updated, durationDays);
    }
  };

  const handleRemoveSlot = (index: number) => {
    if (selectedVehicles.length <= 1) return;
    setOverlapError(null);
    setVehicleError(null);
    const updated = selectedVehicles.filter((_, i) => i !== index);
    setSelectedVehicles(updated);
    if (!booking) {
      recalculateAmounts(updated, durationDays);
    }
  };

  const handleAddImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      const fileList = Array.from(files);
      const compressedList = await Promise.all(fileList.map((file) => compressImage(file)));
      setImages((prev) => [...prev, ...compressedList]);
    } catch (err) {
      console.error('Failed to process image(s)', err);
    } finally {
      e.target.value = '';
    }
  };

  const handleRemoveImage = (indexToRemove: number) => {
    setImages((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const handleModalCustomerCreated = async (customerFormData: CustomerFormData) => {
    const createFn = onCreateCustomer || customerService.create;
    const created = await createFn(customerFormData);
    if (onCustomerCreated) {
      await onCustomerCreated();
    }
    if (created) {
      setValue('customerId', created.id);
      setCustomerMode('existing');
    }
  };

  const handleSelectAnotherVehicleFromConflict = () => {
    setConflictModalOpen(false);
    if (activeConflict) {
      const updated = selectedVehicles.map((s) =>
        s.vehicleId === activeConflict.vehicleId ? { ...s, vehicleId: '' } : s,
      );
      setSelectedVehicles(updated);
      setOverlapError(null);
    }
    setTimeout(() => {
      vehicleSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  };

  const handleChangeDatesFromConflict = () => {
    setConflictModalOpen(false);
    setTimeout(() => {
      pickupDateRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      pickupDateRef.current?.focus();
    }, 80);
  };

  const handleViewExistingFromConflict = (existingBooking: Booking) => {
    setConflictModalOpen(false);
    if (onViewExistingBooking) {
      onViewExistingBooking(existingBooking);
    }
  };

  const handleAddExtraCharge = (preset?: { name: string; unitPrice?: number; description?: string }) => {
    setExtraChargesError(null);
    const unitPrice = preset?.unitPrice ?? 0;
    setExtraCharges((prev) => [
      ...prev,
      {
        id: generateId('EC'),
        name: preset?.name || '',
        description: preset?.description || '',
        quantity: 1,
        unitPrice,
        total: unitPrice,
      },
    ]);
  };

  const handleUpdateExtraCharge = (
    index: number,
    patch: Partial<Pick<BookingExtraCharge, 'name' | 'description' | 'quantity' | 'unitPrice'>>,
  ) => {
    setExtraChargesError(null);
    setExtraCharges((prev) =>
      prev.map((item, i) => {
        if (i !== index) return item;
        const nextQty = Math.max(1, Number(patch.quantity ?? item.quantity) || 1);
        const nextPrice = Math.max(0, Number(patch.unitPrice ?? item.unitPrice) || 0);
        return {
          ...item,
          ...patch,
          quantity: nextQty,
          unitPrice: nextPrice,
          total: nextQty * nextPrice,
        };
      }),
    );
  };

  const handleRemoveExtraCharge = (index: number) => {
    setExtraChargesError(null);
    setExtraCharges((prev) => prev.filter((_, i) => i !== index));
  };

  const onFormSubmit = async (data: FormValues) => {
    setOverlapError(null);
    setVehicleError(null);
    setExtraChargesError(null);
    let finalCustomerId = data.customerId;

    if (customerMode === 'new') {
      const errs: typeof newCustomerErrors = {};
      if (newCustomerData.name.trim().length < 2) {
        errs.name = 'Full name must be at least 2 characters';
      }
      if (newCustomerData.phone.trim().length < 10) {
        errs.phone = 'Phone must be at least 10 digits';
      }
      const trimmedAltPhone = newCustomerData.alternatePhone.trim();
      if (trimmedAltPhone.length > 0 && trimmedAltPhone.length < 10) {
        errs.alternatePhone = 'Emergency contact / alternate phone must be at least 10 digits';
      }
      if (newCustomerData.address.trim().length < 3) {
        errs.address = 'Address is required (at least 3 characters)';
      }

      if (Object.keys(errs).length > 0) {
        setNewCustomerErrors(errs);
        return;
      }

      try {
        const createFn = onCreateCustomer || customerService.create;
        const createdCustomer = await createFn({
          id: newCustomerData.id.trim() || undefined,
          name: newCustomerData.name.trim(),
          phone: newCustomerData.phone.trim(),
          alternatePhone: trimmedAltPhone || undefined,
          address: newCustomerData.address.trim(),
          verificationStatus: 'verified',
          notes: 'Registered during booking creation',
        });

        if (onCustomerCreated) {
          await onCustomerCreated();
        }

        finalCustomerId = createdCustomer.id;
        setValue('customerId', createdCustomer.id);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to create customer';
        setOverlapError(msg);
        return;
      }
    } else {
      if (!finalCustomerId) {
        setOverlapError('Please select a customer or switch to "+ New Customer"');
        return;
      }
    }

    // Vehicle validation
    if (selectedVehicles.length === 0) {
      setVehicleError('Please add at least one vehicle to the booking.');
      return;
    }
    for (let i = 0; i < selectedVehicles.length; i++) {
      if (!selectedVehicles[i].vehicleId) {
        setVehicleError(`Please select a vehicle for Vehicle #${i + 1}`);
        return;
      }
    }
    const chosenIds = selectedVehicles.map((s) => s.vehicleId);
    if (new Set(chosenIds).size !== chosenIds.length) {
      setVehicleError('Each vehicle can only be selected once per booking. Please remove duplicate vehicle selections.');
      return;
    }

    for (let i = 0; i < extraCharges.length; i++) {
      if (!extraCharges[i].name.trim()) {
        setExtraChargesError(`Please enter an item/charge name for Row #${i + 1} or remove it.`);
        return;
      }
    }

    const submittedExtraChargesTotal = computeExtraChargesTotal(extraCharges);
    const submittedFinancials = computeBookingFinancials({
      rentalAmount: Number(data.rentalAmount) || 0,
      securityDeposit: Number(data.securityDeposit) || 0,
      extraChargesTotal: submittedExtraChargesTotal,
      pickupDropCharges: Number(data.pickupDropCharges) || 0,
      advancePayment: Number(data.advancePayment) || 0,
    });

    if (submittedFinancials.advancePayment > submittedFinancials.totalPayable) {
      setOverlapError('Advance / amount received cannot exceed Total Payable.');
      return;
    }

    try {
      // Final live check before persisting (only if booking status blocks availability)
      if (isBookingBlocking({ status: data.status as BookingStatus })) {
        for (const slot of selectedVehicles) {
          const conflict = await bookingService.checkOverlapDetails(
            slot.vehicleId,
            data.pickupDate,
            data.pickupTime,
            data.returnDate,
            data.returnTime,
            booking ? booking.id : undefined,
          );

          if (conflict) {
            setActiveConflict(conflict);
            setConflictModalOpen(true);
            setOverlapError(
              `Cannot confirm: ${conflict.vehicleName} is already reserved (${conflict.bookingId}) with ${conflict.customerName}.`,
            );
            return;
          }
        }
      }

      const vehicleItems: BookingVehicleItem[] = selectedVehicles.map((slot) => {
        const vObj = vehicles.find((v) => v.id === slot.vehicleId);
        return {
          vehicleId: slot.vehicleId,
          vehicleName: vObj ? `${vObj.brand} ${vObj.model}` : slot.vehicleId,
          odometerReading: Number(slot.odometerReading) || 0,
          rentalPrice: vObj?.rentalPrice,
          securityDeposit: vObj?.securityDeposit,
        };
      });

      const cleanedExtraCharges: BookingExtraCharge[] = extraCharges.map((ec) => ({
        id: ec.id,
        name: ec.name.trim(),
        description: ec.description?.trim() || undefined,
        quantity: Math.max(1, Number(ec.quantity) || 1),
        unitPrice: Math.max(0, Number(ec.unitPrice) || 0),
        total: Math.max(1, Number(ec.quantity) || 1) * Math.max(0, Number(ec.unitPrice) || 0),
      }));

      await onSubmit({
        id: data.id?.trim() || undefined,
        bookingType: data.status === 'future_booking' ? 'future' : 'immediate',
        customerId: finalCustomerId,
        vehicleId: vehicleItems[0]?.vehicleId || '',
        vehicles: vehicleItems,
        odometerReading: vehicleItems[0]?.odometerReading || 0,
        pickupDate: data.pickupDate,
        pickupTime: data.pickupTime,
        returnDate: data.returnDate,
        returnTime: data.returnTime,
        rentalAmount: submittedFinancials.rentalAmount,
        securityDeposit: submittedFinancials.securityDeposit,
        extraCharges: cleanedExtraCharges,
        extraChargesTotal: submittedFinancials.extraChargesTotal,
        pickupDropCharges: submittedFinancials.pickupDropCharges,
        totalPayable: submittedFinancials.totalPayable,
        advancePayment: submittedFinancials.advancePayment,
        status: data.status as BookingStatus,
        notes: data.notes || '',
        images,
      });
      onClose();
    } catch (err: unknown) {
      if (err instanceof BookingConflictError) {
        setActiveConflict(err.conflict);
        setConflictModalOpen(true);
        setOverlapError(err.message);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Booking creation failed';
      setOverlapError(msg);
    }
  };

  const pickupDateField = register('pickupDate', {
    onChange: (e) => handleDateChange(e.target.value, undefined),
  });
  const returnDateField = register('returnDate', {
    onChange: (e) => handleDateChange(undefined, e.target.value),
  });

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={booking ? `Edit Booking (${booking.id})` : 'Create New Booking'}
        size="lg"
      >
        <form onSubmit={handleSubmit(onFormSubmit)} className="space-y-5">
          {/* Booking Status (Very First Field) */}
          <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/70 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck size={16} className="text-emerald-400" />
              <span>Booking Status</span>
            </div>

            <Select
              label="Booking Status *"
              includeEmptyOption={false}
              options={[
                { value: 'future_booking', label: 'Future Booking (Blocks vehicle)' },
                { value: 'active', label: 'Active (On Road / Rented)' },
                { value: 'completed', label: 'Completed (Returned)' },
              ]}
              {...register('status')}
              error={errors.status?.message}
            />

            {status === 'future_booking' && (
              <div className="text-xs text-amber-200/90 bg-amber-950/20 border border-amber-500/30 rounded-lg px-3 py-2">
                <strong>Future Booking</strong> reserves the vehicle for the selected pickup and return dates while keeping today's availability unaffected.
              </div>
            )}

            {status === 'active' && (
              <div className="text-xs text-blue-200/90 bg-blue-950/20 border border-blue-500/30 rounded-lg px-3 py-2">
                <strong>Active</strong> marks the vehicle as handed over / currently on the road and blocks overlapping bookings.
              </div>
            )}

            {status === 'completed' && (
              <div className="text-xs text-neutral-300 bg-neutral-950/60 border border-neutral-800 rounded-lg px-3 py-2">
                <strong>Completed</strong> marks the vehicle as returned and releases it for future bookings (subject to operational condition).
              </div>
            )}
          </div>

          {overlapError && (
            <div className="flex items-start justify-between gap-3 p-3.5 rounded-lg bg-red-950/50 border border-red-800 text-red-300 text-sm">
              <div className="flex items-start gap-2.5">
                <AlertCircle size={18} className="shrink-0 mt-0.5 text-red-400" />
                <div>
                  <p className="font-semibold text-red-200">
                    {activeConflict ? 'VEHICLE ALREADY RESERVED' : 'Attention'}
                  </p>
                  <p className="text-xs text-red-300/90 mt-0.5">{overlapError}</p>
                </div>
              </div>
              {activeConflict && (
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  onClick={() => setConflictModalOpen(true)}
                  className="shrink-0"
                >
                  Conflict Details
                </Button>
              )}
            </div>
          )}

          {/* Custom Booking ID (New Booking Only) */}
          {!booking && (
            <div className="p-3.5 rounded-xl border border-neutral-800 bg-neutral-900/60">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-300">
                    <FileText size={14} className="text-emerald-400" />
                    <span>Booking ID</span>
                    <span className="text-[11px] text-neutral-500 font-normal">(Optional)</span>
                  </div>
                  <p className="text-[11px] text-neutral-400 mt-0.5">
                    Enter your custom Booking ID (e.g. BK-101) or leave blank to auto-generate.
                  </p>
                </div>
                <div className="w-full sm:w-60 shrink-0">
                  <Input
                    placeholder="e.g. BK-101 (optional)"
                    className="font-mono uppercase text-xs"
                    {...register('id')}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Customer Selection / Creation */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-800 pb-3">
              <div>
                <span className="text-sm font-semibold text-white">Customer Details</span>
                <p className="text-xs text-neutral-400">
                  Use existing customer records or create one directly without duplicates.
                </p>
              </div>
              {!booking && (
                <div className="flex items-center gap-1 bg-neutral-800/80 p-0.5 rounded-lg border border-neutral-700/60 shrink-0 self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerMode('existing');
                      setOverlapError(null);
                    }}
                    className={cn(
                      'px-3 py-1.5 text-xs font-medium rounded-md transition-all',
                      customerMode === 'existing'
                        ? 'bg-neutral-700 text-white shadow-sm'
                        : 'text-neutral-400 hover:text-white',
                    )}
                  >
                    Existing Customer
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerMode('new');
                      setOverlapError(null);
                    }}
                    className={cn(
                      'flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-all',
                      customerMode === 'new'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-emerald-400 hover:bg-emerald-950/40',
                    )}
                  >
                    <UserPlus size={13} />
                    <span>+ New Customer</span>
                  </button>
                </div>
              )}
            </div>

            {customerMode === 'existing' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-sm font-medium text-neutral-300">
                    Customer Name & Phone *
                  </label>
                  {!booking && (
                    <button
                      type="button"
                      onClick={() => setIsNewCustomerModalOpen(true)}
                      className="text-xs text-emerald-400 hover:text-emerald-300 font-medium flex items-center gap-1 transition-colors"
                    >
                      <UserPlus size={12} />
                      <span>+ New Customer</span>
                    </button>
                  )}
                </div>
                <select
                  value={watch('customerId')}
                  onChange={(e) => {
                    if (e.target.value === '__CREATE_NEW__') {
                      setCustomerMode('new');
                    } else {
                      setValue('customerId', e.target.value);
                      setOverlapError(null);
                    }
                  }}
                  className={cn(
                    'w-full rounded-lg border border-neutral-700 bg-neutral-800/50 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500/40 transition-colors',
                    errors.customerId && 'border-red-500 focus:border-red-500 focus:ring-red-500/40',
                  )}
                >
                  <option key="__empty__" value="">Select customer...</option>
                  {!booking && (
                    <option key="__create_new__" value="__CREATE_NEW__" className="text-emerald-400 font-semibold bg-neutral-900">
                      ➕ + Add New Customer...
                    </option>
                  )}
                  {customers.map((c, idx) => (
                    <option key={c.id || `cust-${idx}`} value={c.id}>
                      {c.name} ({c.phone}) - {c.id}
                    </option>
                  ))}
                </select>
                {selectedCustomerObj && (
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg border border-neutral-800 bg-neutral-950/60 text-xs text-neutral-300">
                    <span>
                      Name: <strong className="text-white">{selectedCustomerObj.name}</strong>
                    </span>
                    <span className="font-mono text-emerald-400">
                      Phone: {selectedCustomerObj.phone}
                    </span>
                  </div>
                )}
                {errors.customerId && (
                  <p className="text-xs text-red-400">{errors.customerId.message}</p>
                )}
              </div>
            ) : (
              <div className="p-4 rounded-xl border border-emerald-800/60 bg-emerald-950/20 space-y-3">
                <div className="flex items-center justify-between border-b border-emerald-900/40 pb-2">
                  <div className="flex items-center gap-2">
                    <UserPlus size={15} className="text-emerald-400" />
                    <span className="text-xs font-bold text-emerald-300 uppercase tracking-wider">
                      New Customer Registration
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsNewCustomerModalOpen(true)}
                    className="text-xs text-neutral-400 hover:text-emerald-300 underline underline-offset-2 transition-colors"
                  >
                    Open in full modal
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Customer ID"
                    placeholder="e.g. CU-101 (optional)"
                    className="font-mono uppercase text-xs"
                    value={newCustomerData.id}
                    onChange={(e) =>
                      setNewCustomerData((prev) => ({ ...prev, id: e.target.value }))
                    }
                    helperText="Leave blank to auto-generate"
                  />
                  <Input
                    label="Full Name *"
                    placeholder="e.g. Rahul Sharma"
                    value={newCustomerData.name}
                    onChange={(e) => {
                      setNewCustomerData((prev) => ({ ...prev, name: e.target.value }));
                      if (newCustomerErrors.name) setNewCustomerErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                    error={newCustomerErrors.name}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Phone Number *"
                    placeholder="e.g. 9876543210"
                    value={newCustomerData.phone}
                    onChange={(e) => {
                      setNewCustomerData((prev) => ({ ...prev, phone: e.target.value }));
                      if (newCustomerErrors.phone) setNewCustomerErrors((prev) => ({ ...prev, phone: undefined }));
                    }}
                    error={newCustomerErrors.phone}
                  />
                  <Input
                    label="Emergency Contact / Alternate Phone"
                    placeholder="e.g. 9876543211 (optional)"
                    value={newCustomerData.alternatePhone}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewCustomerData((prev) => ({ ...prev, alternatePhone: val }));
                      if (newCustomerErrors.alternatePhone && (val.trim().length === 0 || val.trim().length >= 10)) {
                        setNewCustomerErrors((prev) => ({ ...prev, alternatePhone: undefined }));
                      }
                    }}
                    error={newCustomerErrors.alternatePhone}
                  />
                </div>

                <Input
                  label="Address *"
                  placeholder="e.g. 42, Indiranagar, Bengaluru"
                  value={newCustomerData.address}
                  onChange={(e) => {
                    setNewCustomerData((prev) => ({ ...prev, address: e.target.value }));
                    if (newCustomerErrors.address) setNewCustomerErrors((prev) => ({ ...prev, address: undefined }));
                  }}
                  error={newCustomerErrors.address}
                />
              </div>
            )}
          </div>

          {/* Pickup and Return Schedule */}
          <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/60 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Calendar size={16} className="text-emerald-400" />
                Rental Schedule
              </div>
              <div className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-medium">
                Duration: {durationDays} day{durationDays !== 1 ? 's' : ''}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Pickup */}
              <div className="space-y-3">
                <Input
                  label="Pickup Date *"
                  type="date"
                  {...pickupDateField}
                  ref={(el) => {
                    pickupDateField.ref(el);
                    pickupDateRef.current = el;
                  }}
                  error={errors.pickupDate?.message}
                />
                <Input
                  label="Pickup Time *"
                  type="time"
                  {...register('pickupTime')}
                  error={errors.pickupTime?.message}
                />
              </div>

              {/* Return */}
              <div className="space-y-3">
                <Input
                  label="Return Date *"
                  type="date"
                  {...returnDateField}
                  error={errors.returnDate?.message}
                />
                <Input
                  label="Return Time *"
                  type="time"
                  {...register('returnTime')}
                  error={errors.returnTime?.message}
                />
              </div>
            </div>
          </div>

          {/* Vehicles Booked Section */}
          <div
            ref={vehicleSectionRef}
            className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/60 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-800/80 pb-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Bike size={16} className="text-emerald-400" />
                  <span>Vehicle Selection</span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-950/80 border border-emerald-800 text-emerald-300">
                    {selectedVehicles.length} {selectedVehicles.length === 1 ? 'Vehicle' : 'Vehicles'}
                  </span>
                </div>
                <p className="text-xs text-neutral-400 mt-0.5">
                  Filter by category and select available vehicles for the chosen rental dates.
                </p>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                icon={<Plus size={14} />}
                onClick={handleAddSlot}
                className="border-dashed border-emerald-700/60 hover:bg-emerald-950/40 text-emerald-400 hover:text-emerald-300 shrink-0 self-start sm:self-auto"
              >
                + Add Vehicle
              </Button>
            </div>

            {/* Category filter pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <span className="text-[11px] font-medium text-neutral-500 shrink-0 mr-1">Category:</span>
              {(['all', ...VEHICLE_CATEGORIES] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setVehicleCategoryFilter(cat)}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-medium transition-colors shrink-0',
                    vehicleCategoryFilter === cat
                      ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                      : 'bg-neutral-950/60 text-neutral-400 border border-neutral-800 hover:text-white',
                  )}
                >
                  {cat === 'all' ? 'All Categories' : cat}
                </button>
              ))}
            </div>

            {vehicleError && (
              <div className="p-2.5 rounded-lg bg-red-950/40 border border-red-800/80 text-red-300 text-xs flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0 text-red-400" />
                <span>{vehicleError}</span>
              </div>
            )}

            <div className="space-y-3">
              {selectedVehicles.map((slot, index) => {
                const currentVehicle = vehicles.find((v) => v.id === slot.vehicleId);
                const slotAvailability = currentVehicle
                  ? getVehicleAvailabilityForPeriod(
                      currentVehicle,
                      pickupDate,
                      pickupTime || '10:00',
                      returnDate,
                      returnTime || '10:00',
                      allBookings,
                      booking?.id,
                    )
                  : null;

                return (
                  <div
                    key={index}
                    className={cn(
                      'p-3.5 rounded-lg border bg-neutral-950/80 space-y-3 transition-colors',
                      slotAvailability && !slotAvailability.available && isBookingBlocking({ status: status as BookingStatus })
                        ? 'border-red-500/50'
                        : 'border-neutral-800 hover:border-neutral-700/80',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-xs font-mono font-bold">
                          {index + 1}
                        </span>
                        <span className="text-xs font-semibold text-neutral-200">
                          Vehicle #{index + 1}
                        </span>
                        {currentVehicle && (
                          <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-neutral-800/80 text-emerald-400 border border-neutral-700/50">
                            {currentVehicle.category} • {formatCurrency(currentVehicle.rentalPrice)}/day • Deposit: {formatCurrency(currentVehicle.securityDeposit)}
                          </span>
                        )}
                        {slotAvailability && (
                          slotAvailability.available ? (
                            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-medium">
                              <CheckCircle2 size={11} /> Available for Dates
                            </span>
                          ) : slotAvailability.conflict ? (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveConflict(slotAvailability.conflict!);
                                setConflictModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/30 font-medium hover:bg-red-500/25 transition-colors"
                            >
                              <AlertCircle size={11} /> Reserved ({slotAvailability.conflict.bookingId})
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/30 font-medium capitalize">
                              {slotAvailability.reason}
                            </span>
                          )
                        )}
                      </div>

                      {selectedVehicles.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveSlot(index)}
                          className="p-1 text-neutral-400 hover:text-red-400 hover:bg-red-950/40 rounded transition-colors"
                          title="Remove this vehicle"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-neutral-300">
                          Select Vehicle *
                        </label>
                        <select
                          value={slot.vehicleId}
                          onChange={(e) => handleSlotVehicleChange(index, e.target.value)}
                          className="w-full rounded-lg border border-neutral-700 bg-neutral-800/60 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500/40 transition-colors"
                        >
                          <option key="__empty_vehicle__" value="">Choose a vehicle...</option>
                          {categoryFilteredVehicles.map((v) => {
                            const isSelectedElsewhere = selectedVehicles.some(
                              (other, oIdx) => oIdx !== index && other.vehicleId === v.id,
                            );
                            const periodAvail = getVehicleAvailabilityForPeriod(
                              v,
                              pickupDate,
                              pickupTime || '10:00',
                              returnDate,
                              returnTime || '10:00',
                              allBookings,
                              booking?.id,
                            );
                            const availTag = !periodAvail.available
                              ? periodAvail.conflict
                                ? ` [Reserved ${periodAvail.conflict.pickupDate}]`
                                : ` [${periodAvail.reason}]`
                              : ' [Available]';

                            return (
                              <option
                                key={v.id}
                                value={v.id}
                                disabled={isSelectedElsewhere}
                                className={
                                  isSelectedElsewhere || !periodAvail.available
                                    ? 'text-neutral-400'
                                    : ''
                                }
                              >
                                {v.brand} {v.model} ({v.registrationNumber}) — {formatCurrency(v.rentalPrice)}/day
                                {isSelectedElsewhere ? ' (Already selected)' : availTag}
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      <div>
                        <Input
                          label="Odometer Reading (KM)"
                          type="number"
                          placeholder="e.g. 14250"
                          value={slot.odometerReading || ''}
                          onChange={(e) => handleSlotOdometerChange(index, Number(e.target.value))}
                          helperText="Vehicle KM reading at booking/handover"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-1 flex items-center justify-between">
              <button
                type="button"
                onClick={handleAddSlot}
                className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Plus size={14} />
                <span>+ Add Another Vehicle (e.g. 2, 3, 4 vehicles)</span>
              </button>
            </div>
          </div>

          {/* Additional Charges & Accessories */}
          <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/60 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-800/80 pb-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Package size={16} className="text-emerald-400" />
                  <span>Additional Charges &amp; Accessories</span>
                  {extraCharges.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-950/80 border border-emerald-800 text-emerald-300">
                      {extraCharges.length} {extraCharges.length === 1 ? 'Item' : 'Items'}
                    </span>
                  )}
                </div>
                <p className="text-xs text-neutral-400 mt-0.5">
                  Add extra helmets, riding gear, action cameras, microphones, or custom charges.
                </p>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                icon={<Plus size={14} />}
                onClick={() => handleAddExtraCharge()}
                className="border-dashed border-emerald-700/60 hover:bg-emerald-950/40 text-emerald-400 hover:text-emerald-300 shrink-0 self-start sm:self-auto"
              >
                + Add Item
              </Button>
            </div>

            {extraChargesError && (
              <div className="p-2.5 rounded-lg bg-red-950/40 border border-red-800/80 text-red-300 text-xs flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0 text-red-400" />
                <span>{extraChargesError}</span>
              </div>
            )}

            {extraCharges.length === 0 ? (
              <div className="rounded-lg border border-dashed border-neutral-800 bg-neutral-950/40 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs text-neutral-500">
                  No additional charges or accessories added yet.
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { name: 'Extra Helmet', unitPrice: 100 },
                    { name: 'Action Camera', unitPrice: 300 },
                    { name: 'Microphone', unitPrice: 150 },
                  ].map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => handleAddExtraCharge(preset)}
                      className="px-2 py-1 rounded bg-neutral-800/80 border border-neutral-700/70 hover:border-emerald-500/40 text-[11px] text-neutral-300 hover:text-emerald-300 transition-colors"
                    >
                      + {preset.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {extraCharges.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="p-3.5 rounded-lg border border-neutral-800 bg-neutral-950/80 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-neutral-300">
                        Line Item #{idx + 1}
                      </span>
                      <div className="flex items-center gap-3">
                        <span className="text-xs font-mono font-semibold text-emerald-400">
                          Total: {formatCurrency(item.total)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveExtraCharge(idx)}
                          className="p-1 text-neutral-400 hover:text-red-400 hover:bg-red-950/40 rounded transition-colors"
                          title="Remove item"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-4">
                        <Input
                          label="Item / Charge Name *"
                          placeholder="e.g. Extra helmet, Action camera"
                          value={item.name}
                          onChange={(e) =>
                            handleUpdateExtraCharge(idx, { name: e.target.value })
                          }
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <Input
                          label="Description (optional)"
                          placeholder="Optional details or notes"
                          value={item.description || ''}
                          onChange={(e) =>
                            handleUpdateExtraCharge(idx, { description: e.target.value })
                          }
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Input
                          label="Quantity"
                          type="number"
                          min={1}
                          value={item.quantity}
                          onChange={(e) =>
                            handleUpdateExtraCharge(idx, {
                              quantity: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Input
                          label="Price / Item (₹)"
                          type="number"
                          min={0}
                          value={item.unitPrice}
                          onChange={(e) =>
                            handleUpdateExtraCharge(idx, {
                              unitPrice: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>
                ))}

                <div className="flex items-center justify-between pt-2 border-t border-neutral-800/80 text-xs">
                  <span className="text-neutral-400 font-medium">Total Additional Charges:</span>
                  <span className="font-bold font-mono text-sm text-emerald-400">
                    {formatCurrency(extraChargesTotal)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Financial Breakdown */}
          <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/60 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <CreditCard size={16} className="text-emerald-400" />
                Pricing &amp; Payments
              </div>
              <span className="text-[11px] text-neutral-400">
                Total Payable includes Rental, Security Deposit, Accessories &amp; Pickup/Drop
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Input
                label="Rental Amount (₹) *"
                type="number"
                min={0}
                {...register('rentalAmount', { valueAsNumber: true })}
                error={errors.rentalAmount?.message}
              />

              <Input
                label="Security Deposit (₹) *"
                type="number"
                min={0}
                {...register('securityDeposit', { valueAsNumber: true })}
                error={errors.securityDeposit?.message}
              />

              <Input
                label="Pickup & Drop Charges (₹)"
                type="number"
                min={0}
                icon={<Truck size={14} />}
                {...register('pickupDropCharges', { valueAsNumber: true })}
                error={errors.pickupDropCharges?.message}
              />

              <Input
                label="Advance / Amount Received (₹) *"
                type="number"
                min={0}
                {...register('advancePayment', { valueAsNumber: true })}
                error={errors.advancePayment?.message}
              />
            </div>

            {/* Balance breakdown card */}
            <div className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between text-neutral-300">
                <span>Rental Amount</span>
                <span className="font-mono">{formatCurrency(financials.rentalAmount)}</span>
              </div>
              <div className="flex items-center justify-between text-neutral-300">
                <span>+ Security Deposit</span>
                <span className="font-mono">{formatCurrency(financials.securityDeposit)}</span>
              </div>
              <div className="flex items-center justify-between text-neutral-300">
                <span>+ Additional Accessories / Extra Charges</span>
                <span className="font-mono">{formatCurrency(financials.extraChargesTotal)}</span>
              </div>
              <div className="flex items-center justify-between text-neutral-300">
                <span>+ Pickup &amp; Drop Charges</span>
                <span className="font-mono">{formatCurrency(financials.pickupDropCharges)}</span>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-neutral-800 text-sm font-semibold text-white">
                <span>Total Payable</span>
                <span className="font-mono">{formatCurrency(totalPayable)}</span>
              </div>

              <div className="flex items-center justify-between text-emerald-400">
                <span>- Advance / Amount Received</span>
                <span className="font-mono">-{formatCurrency(financials.advancePayment)}</span>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-neutral-800 text-sm">
                <span className="font-semibold text-neutral-200">Remaining Balance Due:</span>
                <span
                  className={`font-bold font-mono text-base ${
                    remainingBalance > 0 ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {formatCurrency(remainingBalance)}
                </span>
              </div>
            </div>
          </div>

          {/* Additional Notes */}
          <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/60">
            <Input
              label="Additional Notes / Helmets / Accessories"
              placeholder="e.g. 2 Helmets provided, ID card deposited..."
              {...register('notes')}
              error={errors.notes?.message}
            />
          </div>

          {/* Photos & Documents Section */}
          <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/60 space-y-3.5">
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Camera size={16} className="text-emerald-400" />
                  Photos & Documents
                </div>
                <p className="text-xs text-neutral-400 mt-0.5">
                  Attach any documents or pictures (e.g. driving license, signed agreement, customer ID, vehicle photos).
                </p>
              </div>

              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors shadow-sm shrink-0">
                <Plus size={14} />
                <span>Add Image</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleAddImages}
                  className="hidden"
                />
              </label>
            </div>

            {images.length === 0 ? (
              <label className="flex flex-col items-center justify-center p-6 border-2 border-dashed border-neutral-700 hover:border-emerald-500/70 rounded-xl bg-neutral-900/40 hover:bg-neutral-800/40 cursor-pointer transition-all text-center group">
                <div className="h-10 w-10 rounded-full bg-emerald-500/10 text-emerald-400 flex items-center justify-center mb-2 group-hover:bg-emerald-500/20 group-hover:scale-110 transition-all">
                  <Camera size={20} />
                </div>
                <span className="text-sm font-semibold text-white group-hover:text-emerald-400 transition-colors">
                  Add Image
                </span>
                <span className="text-xs text-neutral-400 mt-1">
                  Click to upload pictures (add whatever amount of photos you need)
                </span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleAddImages}
                  className="hidden"
                />
              </label>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-1">
                {images.map((img, idx) => (
                  <div
                    key={idx}
                    className="relative group rounded-lg overflow-hidden border border-neutral-800 bg-black h-28 flex items-center justify-center"
                  >
                    <img
                      src={img}
                      alt={`Attached photo ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />

                    <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-black/70 text-neutral-300 backdrop-blur-sm">
                      #{idx + 1}
                    </span>

                    <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-2 transition-opacity">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewImage({
                            url: img,
                            title: `Image #${idx + 1}`,
                          })
                        }
                        className="p-1.5 rounded-lg bg-neutral-800 text-white hover:bg-neutral-700 transition-colors"
                        title="View Full Size"
                      >
                        <Eye size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(idx)}
                        className="p-1.5 rounded-lg bg-red-950/80 text-red-400 hover:bg-red-900 transition-colors"
                        title="Remove"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))}

                <label className="flex flex-col items-center justify-center h-28 border border-dashed border-neutral-700 hover:border-emerald-500/70 rounded-lg bg-neutral-900/40 hover:bg-neutral-800/50 cursor-pointer transition-all text-neutral-400 hover:text-emerald-400 text-center group">
                  <Plus size={20} className="group-hover:scale-110 transition-transform" />
                  <span className="text-xs font-semibold mt-1">Add Image</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleAddImages}
                    className="hidden"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex justify-end gap-3 pt-4 border-t border-neutral-800">
            <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={isSubmitting}
              disabled={Boolean(liveConflict)}
            >
              {booking ? 'Save Changes' : 'Confirm & Create Booking'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Stacked Conflict Warning Modal */}
      <ConflictWarningModal
        isOpen={conflictModalOpen}
        conflict={activeConflict}
        onClose={() => setConflictModalOpen(false)}
        onSelectAnotherVehicle={handleSelectAnotherVehicleFromConflict}
        onViewExistingBooking={handleViewExistingFromConflict}
        onChangeRentalDates={handleChangeDatesFromConflict}
      />

      {/* Stacked Customer Modal */}
      <CustomerModal
        isOpen={isNewCustomerModalOpen}
        onClose={() => setIsNewCustomerModalOpen(false)}
        onSubmit={handleModalCustomerCreated}
        zIndex="z-[60]"
      />

      {/* Image Preview Modal */}
      {previewImage && (
        <Modal
          isOpen={true}
          onClose={() => setPreviewImage(null)}
          title={previewImage.title}
          size="lg"
          zIndex="z-[70]"
        >
          <div className="flex flex-col items-center justify-center p-2 space-y-4">
            <img
              src={previewImage.url}
              alt={previewImage.title}
              className="max-h-[65vh] w-auto max-w-full rounded-lg object-contain shadow-2xl border border-neutral-800"
            />
            <div className="flex justify-end w-full pt-2 border-t border-neutral-800">
              <Button size="sm" variant="ghost" onClick={() => setPreviewImage(null)}>
                Close Preview
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};
