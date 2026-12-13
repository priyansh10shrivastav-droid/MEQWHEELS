export type NotificationType =
  | 'return_due'
  | 'pickup_due'
  | 'hold_expiring'
  | 'booking_conflict'
  | 'vehicle_prep'
  | 'payment_pending'
  | 'maintenance'
  | 'verification'
  | 'system';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  timestamp: string;
  isRead: boolean;
  link?: string;
  severity: 'info' | 'warning' | 'alert' | 'success';
}
