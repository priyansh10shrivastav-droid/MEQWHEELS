import React from 'react';
import { Booking, Payment } from '../../types';
import { PAYMENT_METHOD_LABELS, PAYMENT_TYPE_LABELS } from '../../lib/constants';
import { computeBookingFinancials, computeExtraChargesTotal } from '../../lib/availability';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { formatCurrency, formatDate } from '../../lib/utils';
import {
  CheckCircle,
  Printer,
  Trash2,
} from 'lucide-react';

interface PaymentDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  payment: Payment | null;
  booking?: Booking | null;
  onDelete: (payment: Payment) => void;
}

export const PaymentDetailsModal: React.FC<PaymentDetailsModalProps> = ({
  isOpen,
  onClose,
  payment,
  booking,
  onDelete,
}) => {
  if (!payment) return null;

  const financials = booking
    ? computeBookingFinancials({
        rentalAmount: booking.rentalAmount,
        securityDeposit: booking.securityDeposit,
        extraChargesTotal:
          booking.extraChargesTotal ?? computeExtraChargesTotal(booking.extraCharges),
        pickupDropCharges: booking.pickupDropCharges ?? 0,
        advancePayment: booking.advancePayment,
      })
    : null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Payment Receipt — ${payment.id}`}
      size="md"
    >
      <div className="space-y-6">
        {/* Receipt Header Card */}
        <div className="p-5 rounded-xl border border-neutral-800 bg-neutral-900/60 text-center space-y-2">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400 mb-1 border border-emerald-500/30">
            <CheckCircle size={24} />
          </div>
          <div className="text-xs uppercase tracking-wider text-neutral-400 font-semibold">
            Payment Received
          </div>
          <div className="text-3xl font-extrabold text-white font-mono">
            {formatCurrency(payment.amount)}
          </div>
          <div className="text-xs text-neutral-400">
            {PAYMENT_TYPE_LABELS[payment.paymentType] || payment.paymentType} •{' '}
            {PAYMENT_METHOD_LABELS[payment.paymentMethod] || payment.paymentMethod}
          </div>
        </div>

        {/* Detailed Breakdown */}
        <div className="space-y-3 text-sm">
          <div className="flex justify-between py-2 border-b border-neutral-800">
            <span className="text-neutral-400">Receipt ID</span>
            <span className="font-mono text-white font-semibold">{payment.id}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-neutral-800">
            <span className="text-neutral-400">Customer Name</span>
            <span className="text-white font-medium">{payment.customerName}</span>
          </div>
          {payment.bookingId && (
            <div className="flex justify-between py-2 border-b border-neutral-800">
              <span className="text-neutral-400">Linked Booking ID</span>
              <span className="font-mono text-emerald-400 font-semibold">{payment.bookingId}</span>
            </div>
          )}
          <div className="flex justify-between py-2 border-b border-neutral-800">
            <span className="text-neutral-400">Transaction Reference</span>
            <span className="font-mono text-neutral-300">{payment.transactionReference}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-neutral-800">
            <span className="text-neutral-400">Payment Date</span>
            <span className="text-neutral-300">{formatDate(payment.paymentDate)}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-neutral-800">
            <span className="text-neutral-400">Payment Method</span>
            <span className="uppercase text-neutral-300 font-medium">{payment.paymentMethod}</span>
          </div>
          {payment.notes && (
            <div className="py-2 border-b border-neutral-800">
              <span className="text-neutral-400 block mb-1">Notes:</span>
              <span className="text-neutral-300 text-xs italic">{payment.notes}</span>
            </div>
          )}
        </div>

        {/* Linked Booking Charges & Balance Receipt Breakdown */}
        {booking && financials && (
          <div className="p-3.5 rounded-xl border border-neutral-800 bg-neutral-900/50 space-y-2 text-xs">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400 pb-1 border-b border-neutral-800">
              Booking Receipt Breakdown ({booking.id})
            </div>
            <div className="flex justify-between text-neutral-300">
              <span>Rental Amount</span>
              <span className="font-mono">{formatCurrency(financials.rentalAmount)}</span>
            </div>
            <div className="flex justify-between text-neutral-300">
              <span>Security Deposit</span>
              <span className="font-mono">{formatCurrency(financials.securityDeposit)}</span>
            </div>
            <div className="flex justify-between text-neutral-300">
              <span>Additional Charges &amp; Accessories</span>
              <span className="font-mono">{formatCurrency(financials.extraChargesTotal)}</span>
            </div>
            {booking.extraCharges && booking.extraCharges.length > 0 && (
              <div className="pl-3 space-y-1 text-[11px] text-neutral-400 border-l border-neutral-800">
                {booking.extraCharges.map((ec, idx) => (
                  <div key={ec.id || idx} className="flex justify-between">
                    <span>
                      {ec.name} × {ec.quantity}
                    </span>
                    <span className="font-mono">{formatCurrency(ec.total)}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-between text-neutral-300">
              <span>Pickup &amp; Drop Charges</span>
              <span className="font-mono">{formatCurrency(financials.pickupDropCharges)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-neutral-800 font-semibold text-white">
              <span>Total Payable</span>
              <span className="font-mono">
                {formatCurrency(booking.totalPayable ?? financials.totalPayable)}
              </span>
            </div>
            <div className="flex justify-between text-emerald-400">
              <span>Total Received</span>
              <span className="font-mono">{formatCurrency(financials.advancePayment)}</span>
            </div>
            <div className="flex justify-between pt-1 border-t border-neutral-800 font-bold text-amber-400">
              <span>Remaining Balance Due</span>
              <span className="font-mono">
                {formatCurrency(booking.remainingBalance ?? financials.remainingBalance)}
              </span>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-between pt-4 border-t border-neutral-800 gap-2">
          <Button
            variant="danger"
            size="sm"
            icon={<Trash2 size={15} />}
            onClick={() => {
              onClose();
              onDelete(payment);
            }}
          >
            Delete Payment
          </Button>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" icon={<Printer size={15} />} onClick={() => window.print()}>
              Print Receipt
            </Button>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
