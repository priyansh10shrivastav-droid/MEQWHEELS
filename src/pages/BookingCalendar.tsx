import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  addDays,
  addMonths,
  addWeeks,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  isToday,
  startOfMonth,
  startOfWeek,
  subMonths,
  subWeeks,
} from 'date-fns';
import { useBookings } from '../hooks/useBookings';
import { useVehicles } from '../hooks/useVehicles';
import { useCustomers } from '../hooks/useCustomers';
import { Booking, BookingFormData, Vehicle } from '../types';
import { BookingDetailsModal } from '../components/bookings/BookingDetailsModal';
import { BookingModal } from '../components/bookings/BookingModal';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
import { StatusBadge } from '../components/shared/StatusBadge';
import { Button } from '../components/ui/Button';
import {
  bookingIncludesVehicle,
  getBookingPickupMs,
  getBookingReturnMs,
  isBookingBlocking,
  isHoldExpired,
} from '../lib/availability';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { cn, combineDateAndTime, formatDate, formatTime12h } from '../lib/utils';
import {
  ArrowLeft,
  Bike,
  Building2,
  Calendar as CalendarIcon,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  GanttChart,
  Plus,
} from 'lucide-react';

type CalendarView = 'month' | 'week' | 'vehicle';
type VehicleTypeFilter = 'all' | 'bikes' | 'scooters' | 'cars';

interface BranchOption {
  id: string;
  name: string;
}

function getBookingColorClasses(booking: Booking, hasConflict: boolean): string {
  if (hasConflict) {
    return 'bg-red-500/20 text-red-300 border-red-500/40 hover:bg-red-500/30';
  }
  if (booking.status === 'active') {
    return 'bg-blue-500/20 text-blue-300 border-blue-500/40 hover:bg-blue-500/30';
  }
  if (
    booking.status === 'future_booking' ||
    booking.status === 'confirmed' ||
    (booking.status === 'hold' && !isHoldExpired(booking))
  ) {
    return 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40 hover:bg-yellow-500/30';
  }
  // Completed, Cancelled, Enquiry, Expired Hold
  return 'bg-neutral-700/40 text-neutral-400 border-neutral-600/40 hover:bg-neutral-700/60';
}

function getVehicleCategoryGroup(category: Vehicle['category']): VehicleTypeFilter {
  if (category === 'Scooter' || category === 'Electric') return 'scooters';
  if (category === 'Car') return 'cars';
  return 'bikes';
}

export const BookingCalendar: React.FC = () => {
  const navigate = useNavigate();
  const { bookings, loading, createBooking, updateBooking, cancelBooking } = useBookings();
  const { vehicles } = useVehicles();
  const { customers, refresh: refreshCustomers, createCustomer } = useCustomers();

  const [viewMode, setViewMode] = useState<CalendarView>('vehicle');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [typeFilter, setTypeFilter] = useState<VehicleTypeFilter>('all');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [branches, setBranches] = useState<BranchOption[]>([
    { id: 'MEQ Wheels Bengaluru Hub', name: 'MEQ Wheels Bengaluru Hub' },
  ]);

  // Modals
  const [detailsBooking, setDetailsBooking] = useState<Booking | null>(null);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [quickVehicleId, setQuickVehicleId] = useState<string | undefined>(undefined);
  const [quickPickupDate, setQuickPickupDate] = useState<string | undefined>(undefined);

  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: async () => {},
  });

  // Load branches if configured in Supabase
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    void (async () => {
      try {
        const { data } = await supabase.from('branches').select('id, name').eq('is_active', true);
        if (data && data.length > 0) {
          setBranches(data.map((b: any) => ({ id: b.id, name: b.name })));
        }
      } catch {
        // Ignore offline branch fetch notice
      }
    })();
  }, []);

  // Keep open details modal synced
  useEffect(() => {
    if (detailsBooking) {
      const refreshed = bookings.find((b) => b.id === detailsBooking.id);
      if (refreshed) setDetailsBooking(refreshed);
    }
  }, [bookings, detailsBooking]);

  const filteredVehicles = useMemo(() => {
    return vehicles.filter((v) => {
      if (typeFilter !== 'all' && getVehicleCategoryGroup(v.category) !== typeFilter) {
        return false;
      }
      if (branchFilter !== 'all') {
        const vBranch = v.branchId || v.branchName || 'MEQ Wheels Bengaluru Hub';
        if (vBranch !== branchFilter && v.branchName !== branchFilter) return false;
      }
      return true;
    });
  }, [vehicles, typeFilter, branchFilter]);

  const filteredVehicleIds = useMemo(
    () => new Set(filteredVehicles.map((v) => v.id)),
    [filteredVehicles],
  );

  // Detect any overlapping blocking bookings for conflict highlighting
  const conflictBookingIds = useMemo(() => {
    const conflicts = new Set<string>();
    const blocking = bookings.filter((b) => isBookingBlocking(b));
    for (let i = 0; i < blocking.length; i++) {
      for (let j = i + 1; j < blocking.length; j++) {
        const a = blocking[i];
        const b = blocking[j];
        const sharesVehicle =
          a.vehicleId === b.vehicleId ||
          Boolean(a.vehicles?.some((va) => bookingIncludesVehicle(b, va.vehicleId)));
        if (!sharesVehicle) continue;
        const aStart = getBookingPickupMs(a);
        const aEnd = getBookingReturnMs(a);
        const bStart = getBookingPickupMs(b);
        const bEnd = getBookingReturnMs(b);
        if (aStart < bEnd && aEnd > bStart) {
          conflicts.add(a.id);
          conflicts.add(b.id);
        }
      }
    }
    return conflicts;
  }, [bookings]);

  const filteredBookings = useMemo(() => {
    return bookings.filter((b) => {
      const matchesVehicle =
        filteredVehicleIds.has(b.vehicleId) ||
        Boolean(b.vehicles?.some((v) => filteredVehicleIds.has(v.vehicleId)));
      return matchesVehicle;
    });
  }, [bookings, filteredVehicleIds]);

  const getBookingsForDay = (dateStr: string) => {
    const dayStart = combineDateAndTime(dateStr, '00:00:00').getTime();
    const dayEnd = combineDateAndTime(dateStr, '23:59:59').getTime();
    return filteredBookings.filter((b) => {
      const bStart = getBookingPickupMs(b);
      const bEnd = getBookingReturnMs(b);
      return bStart <= dayEnd && bEnd >= dayStart;
    });
  };

  const getVehicleBookingsForDay = (vehicleId: string, dateStr: string) => {
    const dayStart = combineDateAndTime(dateStr, '00:00:00').getTime();
    const dayEnd = combineDateAndTime(dateStr, '23:59:59').getTime();
    return bookings.filter((b) => {
      if (!bookingIncludesVehicle(b, vehicleId)) return false;
      const bStart = getBookingPickupMs(b);
      const bEnd = getBookingReturnMs(b);
      return bStart <= dayEnd && bEnd >= dayStart;
    });
  };

  const monthDays = useMemo(() => {
    const monthStart = startOfMonth(anchorDate);
    const monthEnd = endOfMonth(anchorDate);
    const calStart = startOfWeek(monthStart, { weekStartsOn: 1 });
    const calEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
    return eachDayOfInterval({ start: calStart, end: calEnd });
  }, [anchorDate]);

  const weekDays = useMemo(() => {
    const wStart = startOfWeek(anchorDate, { weekStartsOn: 1 });
    const wEnd = endOfWeek(anchorDate, { weekStartsOn: 1 });
    return eachDayOfInterval({ start: wStart, end: wEnd });
  }, [anchorDate]);

  const handlePrev = () => {
    if (viewMode === 'month') setAnchorDate((d) => subMonths(d, 1));
    else setAnchorDate((d) => subWeeks(d, 1));
  };

  const handleNext = () => {
    if (viewMode === 'month') setAnchorDate((d) => addMonths(d, 1));
    else setAnchorDate((d) => addWeeks(d, 1));
  };

  const openQuickBooking = (vehicleId?: string, dateStr?: string) => {
    setEditingBooking(null);
    setQuickVehicleId(vehicleId);
    setQuickPickupDate(dateStr);
    setIsFormOpen(true);
  };

  const handleFormSubmit = async (data: BookingFormData) => {
    if (editingBooking) {
      await updateBooking(editingBooking.id, data);
    } else {
      await createBooking(data);
    }
    setIsFormOpen(false);
    setEditingBooking(null);
  };

  const handleCancelClick = (booking: Booking) => {
    setConfirmDialog({
      isOpen: true,
      title: 'Cancel Booking',
      message: `Cancel booking ${booking.id} for ${booking.customerName}? The vehicle will be released for these dates.`,
      onConfirm: async () => {
        await cancelBooking(booking.id);
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
      },
    });
  };

  const periodTitle =
    viewMode === 'month'
      ? format(anchorDate, 'MMMM yyyy')
      : `${format(weekDays[0], 'dd MMM')} – ${format(weekDays[6], 'dd MMM yyyy')}`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => navigate('/bookings')}
            className="mt-1 p-2 rounded-lg border border-neutral-800 bg-neutral-900 text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
            title="Back to Bookings"
          >
            <ArrowLeft size={16} />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">Booking Calendar</h1>
            <p className="text-sm text-neutral-400 mt-1">
              Visual fleet schedule, future reservations, and conflict monitoring.
            </p>
          </div>
        </div>

        <Button
          icon={<Plus size={18} />}
          onClick={() => openQuickBooking(undefined, format(anchorDate, 'yyyy-MM-dd'))}
        >
          New Booking
        </Button>
      </div>

      {/* Controls Bar: View Switcher, Date Navigation, Legend */}
      <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* View Mode Tabs */}
          <div className="flex items-center gap-1.5 bg-neutral-950/80 p-1 rounded-xl border border-neutral-800 self-start">
            <button
              type="button"
              onClick={() => setViewMode('vehicle')}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                viewMode === 'vehicle'
                  ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                  : 'text-neutral-400 hover:text-white',
              )}
            >
              <GanttChart size={14} />
              Vehicle Schedule
            </button>
            <button
              type="button"
              onClick={() => setViewMode('week')}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                viewMode === 'week'
                  ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                  : 'text-neutral-400 hover:text-white',
              )}
            >
              <CalendarDays size={14} />
              Weekly
            </button>
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                viewMode === 'month'
                  ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                  : 'text-neutral-400 hover:text-white',
              )}
            >
              <CalendarIcon size={14} />
              Monthly
            </button>
          </div>

          {/* Date Navigation */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrev}
              className="p-2 rounded-lg border border-neutral-800 bg-neutral-950 text-neutral-300 hover:text-white hover:bg-neutral-800 transition-colors"
              aria-label="Previous period"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="min-w-[180px] text-center text-sm font-semibold text-white">
              {periodTitle}
            </span>
            <button
              type="button"
              onClick={handleNext}
              className="p-2 rounded-lg border border-neutral-800 bg-neutral-950 text-neutral-300 hover:text-white hover:bg-neutral-800 transition-colors"
              aria-label="Next period"
            >
              <ChevronRight size={16} />
            </button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setAnchorDate(new Date())}
            >
              Today
            </Button>
          </div>
        </div>

        {/* Filters & Status Color Legend */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3 border-t border-neutral-800/80">
          {/* Vehicle Type & Branch Filters */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: 'All Vehicles' },
                { id: 'bikes', label: 'Bikes' },
                { id: 'scooters', label: 'Scooters' },
                { id: 'cars', label: 'Cars' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeFilter(tab.id)}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                  typeFilter === tab.id
                    ? 'bg-neutral-800 text-white border border-neutral-700'
                    : 'text-neutral-400 hover:bg-neutral-800/40 hover:text-white',
                )}
              >
                {tab.label}
              </button>
            ))}

            <div className="flex items-center gap-1.5 ml-1 pl-2 border-l border-neutral-800">
              <Building2 size={14} className="text-neutral-500" />
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="rounded-lg border border-neutral-800 bg-neutral-950 px-2.5 py-1.5 text-xs text-neutral-200 focus:border-emerald-500 focus:outline-none"
                aria-label="Filter by Branch"
              >
                <option value="all">All Branches</option>
                {branches.map((br) => (
                  <option key={br.id} value={br.id}>
                    {br.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Status Legend */}
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              Available
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-yellow-400" />
              Future Reserved
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
              Active Rental
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
              Maintenance / Conflict
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-neutral-500" />
              Completed / Cancelled
            </span>
          </div>
        </div>
      </div>

      {/* Calendar Content */}
      {loading ? (
        <div className="py-20 flex justify-center items-center rounded-xl border border-neutral-800 bg-neutral-900">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-500" />
        </div>
      ) : viewMode === 'vehicle' ? (
        /* VEHICLE-WISE SCHEDULE MATRIX (7-DAY WINDOW) */
        <div className="rounded-xl border border-neutral-800 bg-neutral-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[900px]">
              <thead>
                <tr className="border-b border-neutral-800 bg-neutral-950/70">
                  <th className="px-4 py-3 text-xs font-semibold text-neutral-400 uppercase tracking-wider w-60 sticky left-0 bg-[#101010] z-10 border-r border-neutral-800">
                    Vehicle ({filteredVehicles.length})
                  </th>
                  {weekDays.map((day) => {
                    const today = isToday(day);
                    return (
                      <th
                        key={day.toISOString()}
                        className={cn(
                          'px-2 py-3 text-center text-xs font-semibold border-r border-neutral-800/60 last:border-r-0',
                          today ? 'bg-emerald-950/25 text-emerald-300' : 'text-neutral-400',
                        )}
                      >
                        <div>{format(day, 'EEE')}</div>
                        <div className={cn('text-sm font-bold mt-0.5', today ? 'text-emerald-400' : 'text-white')}>
                          {format(day, 'dd MMM')}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/70">
                {filteredVehicles.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-sm text-neutral-500">
                      No vehicles match the selected filters.
                    </td>
                  </tr>
                ) : (
                  filteredVehicles.map((vehicle) => {
                    const isMaint = vehicle.status === 'maintenance' || vehicle.status === 'inactive';
                    return (
                      <tr key={vehicle.id} className="hover:bg-neutral-800/20">
                        <td className="px-4 py-3 sticky left-0 bg-[#121212] z-10 border-r border-neutral-800">
                          <div className="flex items-center gap-2.5">
                            <div
                              className={cn(
                                'h-8 w-8 rounded-lg flex items-center justify-center border shrink-0',
                                isMaint
                                  ? 'bg-red-500/15 border-red-500/30 text-red-400'
                                  : 'bg-neutral-800 border-neutral-700 text-neutral-300',
                              )}
                            >
                              <Bike size={15} />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate">
                                {vehicle.brand} {vehicle.model}
                              </div>
                              <div className="text-[11px] font-mono text-neutral-400">
                                {vehicle.registrationNumber}
                              </div>
                            </div>
                          </div>
                        </td>

                        {weekDays.map((day) => {
                          const dateStr = format(day, 'yyyy-MM-dd');
                          const dayBookings = getVehicleBookingsForDay(vehicle.id, dateStr);
                          const blockingOnDay = dayBookings.filter((b) => isBookingBlocking(b));
                          const hasDayConflict = blockingOnDay.length > 1;

                          return (
                            <td
                              key={dateStr}
                              className="p-1.5 align-top border-r border-neutral-800/50 last:border-r-0 min-w-[115px]"
                            >
                              {isMaint ? (
                                <div className="h-full min-h-[54px] rounded-lg border border-red-500/30 bg-red-500/10 p-1.5 flex items-center justify-center text-[11px] font-medium text-red-300 capitalize">
                                  {vehicle.status}
                                </div>
                              ) : dayBookings.length === 0 ? (
                                <button
                                  type="button"
                                  onClick={() => openQuickBooking(vehicle.id, dateStr)}
                                  className="w-full h-full min-h-[54px] rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] hover:bg-emerald-500/15 hover:border-emerald-500/40 p-1.5 flex flex-col items-center justify-center text-[11px] text-emerald-400/90 transition-colors group"
                                  title={`Reserve ${vehicle.brand} ${vehicle.model} on ${format(day, 'dd MMM')}`}
                                >
                                  <span className="font-medium group-hover:hidden">Available</span>
                                  <span className="hidden group-hover:inline-flex items-center gap-1 font-semibold">
                                    <Plus size={11} /> Book
                                  </span>
                                </button>
                              ) : (
                                <div className="space-y-1">
                                  {dayBookings.map((b) => {
                                    const isConf = hasDayConflict || conflictBookingIds.has(b.id);
                                    return (
                                      <button
                                        key={b.id}
                                        type="button"
                                        onClick={() => {
                                          setDetailsBooking(b);
                                          setIsDetailsOpen(true);
                                        }}
                                        className={cn(
                                          'w-full text-left p-1.5 rounded-lg border text-[11px] transition-colors',
                                          getBookingColorClasses(b, isConf),
                                        )}
                                      >
                                        <div className="font-semibold truncate">{b.customerName}</div>
                                        <div className="text-[10px] opacity-85 truncate">
                                          {formatTime12h(b.pickupTime)} – {formatTime12h(b.returnTime)}
                                        </div>
                                        <div className="text-[9px] uppercase tracking-wider font-bold mt-0.5 opacity-90">
                                          {isConf ? 'Conflict' : b.status}
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : viewMode === 'week' ? (
        /* WEEKLY CALENDAR VIEW */
        <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
          {weekDays.map((day) => {
            const dateStr = format(day, 'yyyy-MM-dd');
            const dayBookings = getBookingsForDay(dateStr);
            const today = isToday(day);

            return (
              <div
                key={dateStr}
                className={cn(
                  'rounded-xl border bg-neutral-900 flex flex-col min-h-[320px]',
                  today ? 'border-emerald-500/40' : 'border-neutral-800',
                )}
              >
                <div
                  className={cn(
                    'px-3 py-2.5 border-b flex items-center justify-between',
                    today ? 'border-emerald-500/30 bg-emerald-950/20' : 'border-neutral-800 bg-neutral-950/50',
                  )}
                >
                  <div>
                    <span className="text-[11px] uppercase tracking-wider text-neutral-400">
                      {format(day, 'EEE')}
                    </span>
                    <div className={cn('text-sm font-bold', today ? 'text-emerald-400' : 'text-white')}>
                      {format(day, 'dd MMM')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openQuickBooking(undefined, dateStr)}
                    className="p-1 rounded-md text-neutral-400 hover:text-emerald-400 hover:bg-neutral-800 transition-colors"
                    title="Add booking on this date"
                  >
                    <Plus size={14} />
                  </button>
                </div>

                <div className="p-2 space-y-2 flex-1 overflow-y-auto">
                  {dayBookings.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-xs text-neutral-600 italic py-6">
                      All available
                    </div>
                  ) : (
                    dayBookings.map((b) => {
                      const isConf = conflictBookingIds.has(b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            setDetailsBooking(b);
                            setIsDetailsOpen(true);
                          }}
                          className={cn(
                            'w-full text-left p-2.5 rounded-lg border text-xs space-y-1 transition-colors',
                            getBookingColorClasses(b, isConf),
                          )}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold truncate">{b.customerName}</span>
                            <StatusBadge status={b.status} type="booking" />
                          </div>
                          <div className="text-[11px] font-medium opacity-90 truncate">
                            {b.vehicleName}
                          </div>
                          <div className="text-[10px] opacity-80">
                            {formatDate(b.pickupDate)} {formatTime12h(b.pickupTime)} → {formatDate(b.returnDate)} {formatTime12h(b.returnTime)}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* MONTHLY CALENDAR GRID */
        <div className="rounded-xl border border-neutral-800 bg-neutral-900 overflow-hidden">
          <div className="grid grid-cols-7 border-b border-neutral-800 bg-neutral-950/70">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
              <div
                key={d}
                className="py-2.5 px-2 text-center text-xs font-semibold text-neutral-400 uppercase tracking-wider border-r border-neutral-800/60 last:border-r-0"
              >
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-neutral-800/70">
            {monthDays.map((day) => {
              const dateStr = format(day, 'yyyy-MM-dd');
              const inMonth = isSameMonth(day, anchorDate);
              const today = isToday(day);
              const dayBookings = getBookingsForDay(dateStr);

              return (
                <div
                  key={dateStr}
                  className={cn(
                    'min-h-[120px] p-2 flex flex-col gap-1.5 transition-colors',
                    inMonth ? 'bg-neutral-900/40' : 'bg-neutral-950/60 opacity-50',
                    today && 'ring-1 ring-inset ring-emerald-500/40 bg-emerald-950/10',
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={cn(
                        'text-xs font-semibold px-1.5 py-0.5 rounded',
                        today ? 'bg-emerald-500 text-black font-bold' : 'text-neutral-300',
                      )}
                    >
                      {format(day, 'd')}
                    </span>
                    <button
                      type="button"
                      onClick={() => openQuickBooking(undefined, dateStr)}
                      className="p-0.5 rounded text-neutral-500 hover:text-emerald-400 hover:bg-neutral-800 transition-colors"
                      title={`New booking on ${format(day, 'dd MMM')}`}
                    >
                      <Plus size={12} />
                    </button>
                  </div>

                  <div className="space-y-1 flex-1 overflow-y-auto max-h-24">
                    {dayBookings.map((b) => {
                      const isConf = conflictBookingIds.has(b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            setDetailsBooking(b);
                            setIsDetailsOpen(true);
                          }}
                          className={cn(
                            'w-full text-left px-1.5 py-1 rounded border text-[10px] leading-tight transition-colors',
                            getBookingColorClasses(b, isConf),
                          )}
                          title={`${b.customerName} — ${b.vehicleName} (${formatDate(b.pickupDate)} ${formatTime12h(b.pickupTime)} → ${formatDate(b.returnDate)} ${formatTime12h(b.returnTime)})`}
                        >
                          <div className="font-semibold truncate">{b.vehicleName}</div>
                          <div className="truncate opacity-85">
                            {b.customerName} • {formatTime12h(b.pickupTime)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Booking Modal */}
      <BookingModal
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          setEditingBooking(null);
        }}
        onSubmit={handleFormSubmit}
        booking={editingBooking}
        customers={customers.filter((c) => !c.isArchived)}
        vehicles={vehicles}
        bookings={bookings}
        initialVehicleId={quickVehicleId}
        initialPickupDate={quickPickupDate}
        onCreateCustomer={createCustomer}
        onCustomerCreated={refreshCustomers}
        onViewExistingBooking={(existing) => {
          setIsFormOpen(false);
          setEditingBooking(null);
          setDetailsBooking(existing);
          setIsDetailsOpen(true);
        }}
      />

      {/* Booking Details Modal */}
      <BookingDetailsModal
        isOpen={isDetailsOpen}
        onClose={() => {
          setIsDetailsOpen(false);
          setDetailsBooking(null);
        }}
        booking={detailsBooking}
        onEdit={(b) => {
          setEditingBooking(b);
          setIsFormOpen(true);
        }}
        onCancel={handleCancelClick}
        onRecordPayment={(b) =>
          navigate(
            `/payments?action=new&bookingId=${b.id}&customerId=${b.customerId}&amount=${b.remainingBalance}`,
          )
        }
        onStatusChange={async (id, status) => {
          await updateBooking(id, { status });
        }}
      />

      {/* Confirm Cancel Dialog */}
      <ConfirmDialog
        isOpen={confirmDialog.isOpen}
        onClose={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={confirmDialog.onConfirm}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmLabel="Yes, Cancel Booking"
        variant="danger"
      />
    </div>
  );
};

export default BookingCalendar;
