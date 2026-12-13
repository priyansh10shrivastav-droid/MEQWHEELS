import React from 'react';
import { Booking, BookingConflict } from '../../types';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { StatusBadge } from '../shared/StatusBadge';
import { formatFullDateTime } from '../../lib/utils';
import { AlertTriangle, Bike, Calendar, Eye, User } from 'lucide-react';

interface ConflictWarningModalProps {
  isOpen: boolean;
  conflict: BookingConflict | null;
  onClose: () => void;
  onSelectAnotherVehicle: () => void;
  onViewExistingBooking: (booking: Booking) => void;
  onChangeRentalDates: () => void;
}

export const ConflictWarningModal: React.FC<ConflictWarningModalProps> = ({
  isOpen,
  conflict,
  onClose,
  onSelectAnotherVehicle,
  onViewExistingBooking,
  onChangeRentalDates,
}) => {
  if (!conflict) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="VEHICLE ALREADY RESERVED"
      size="md"
      zIndex="z-[65]"
    >
      <div className="space-y-5">
        {/* Warning header */}
        <div className="flex items-start gap-3 p-4 rounded-xl border border-red-500/40 bg-red-950/30">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500/20 text-red-400 border border-red-500/30">
            <AlertTriangle size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-white">{conflict.vehicleName}</h3>
              {conflict.vehicleRegistration && (
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-neutral-800 text-neutral-300 border border-neutral-700">
                  {conflict.vehicleRegistration}
                </span>
              )}
            </div>
            <p className="text-sm text-red-200/90 mt-1">
              An existing booking conflicts with your selected rental dates.
            </p>
          </div>
        </div>

        {/* Existing booking details */}
        <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/70 space-y-3">
          <div className="flex items-center justify-between border-b border-neutral-800 pb-2.5">
            <span className="text-xs font-semibold text-neutral-400 uppercase tracking-wider">
              Existing Booking
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-neutral-200 bg-neutral-800 px-2 py-0.5 rounded border border-neutral-700">
                {conflict.bookingId}
              </span>
              <StatusBadge status={conflict.status} type="booking" />
            </div>
          </div>

          <div className="space-y-2.5 text-sm">
            <div className="flex items-center gap-2.5 text-neutral-200">
              <User size={15} className="text-emerald-400 shrink-0" />
              <span>
                <span className="text-neutral-400">Customer:</span>{' '}
                <strong className="text-white">{conflict.customerName || conflict.customerId}</strong>
                {conflict.customerPhone && (
                  <span className="text-neutral-400 text-xs ml-1.5">({conflict.customerPhone})</span>
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <div className="p-2.5 rounded-lg border border-neutral-800 bg-neutral-950/70">
                <span className="text-[11px] text-neutral-500 block">Pickup</span>
                <span className="text-xs font-semibold text-white">
                  {formatFullDateTime(conflict.pickupDate, conflict.pickupTime)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg border border-neutral-800 bg-neutral-950/70">
                <span className="text-[11px] text-neutral-500 block">Return</span>
                <span className="text-xs font-semibold text-white">
                  {formatFullDateTime(conflict.returnDate, conflict.returnTime)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2 border-t border-neutral-800">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={<Bike size={15} />}
            onClick={onSelectAnotherVehicle}
          >
            Select Another Vehicle
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            icon={<Eye size={15} />}
            onClick={() => onViewExistingBooking(conflict.booking)}
          >
            View Existing Booking
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            icon={<Calendar size={15} />}
            onClick={onChangeRentalDates}
          >
            Change Rental Dates
          </Button>
        </div>
      </div>
    </Modal>
  );
};
