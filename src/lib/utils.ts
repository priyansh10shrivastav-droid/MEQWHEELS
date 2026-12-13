import { format, differenceInDays, parseISO, isAfter, isBefore, isEqual, startOfDay } from 'date-fns';

export function generateId(prefix: string): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 8);
  return `${prefix}-${timestamp}${random}`.toUpperCase();
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDate(dateString: string): string {
  if (!dateString) return '';
  try {
    return format(parseISO(dateString), 'dd MMM yyyy');
  } catch {
    return dateString;
  }
}

export function formatTime12h(timeString?: string): string {
  if (!timeString) return '10:00 AM';
  const [hRaw, mRaw] = timeString.split(':');
  const h = parseInt(hRaw || '10', 10);
  const m = (mRaw || '00').substring(0, 2);
  if (Number.isNaN(h)) return timeString;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${suffix}`;
}

export function formatDateTime(dateString: string, timeString?: string): string {
  if (!dateString) return '';
  try {
    const formatted = format(parseISO(dateString), 'dd MMM yyyy');
    return timeString ? `${formatted}, ${formatTime12h(timeString)}` : formatted;
  } catch {
    return dateString;
  }
}

export function formatFullDateTime(dateString: string, timeString?: string): string {
  if (!dateString) return '';
  try {
    const formatted = format(parseISO(dateString), 'dd MMMM yyyy');
    return timeString ? `${formatted}, ${formatTime12h(timeString)}` : formatted;
  } catch {
    return dateString;
  }
}

export function normalizeTimeString(timeString?: string): string {
  if (!timeString) return '10:00:00';
  const parts = timeString.trim().split(':');
  const hh = (parts[0] || '10').padStart(2, '0');
  const mm = (parts[1] || '00').padStart(2, '0');
  const ss = (parts[2] || '00').substring(0, 2).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * Combines a YYYY-MM-DD date and HH:mm(:ss) time in local timezone consistently
 * so timestamps never shift across midnight due to UTC parsing quirks.
 */
export function combineDateAndTime(dateStr: string, timeStr?: string): Date {
  const safeDate = (dateStr || '').trim().substring(0, 10);
  const safeTime = normalizeTimeString(timeStr);
  const [y, m, d] = safeDate.split('-').map((n) => parseInt(n, 10));
  const [hh, mm, ss] = safeTime.split(':').map((n) => parseInt(n, 10));
  if (!y || !m || !d) {
    return new Date(NaN);
  }
  return new Date(y, m - 1, d, hh || 0, mm || 0, ss || 0, 0);
}

export function toLocalIsoWithOffset(dateStr: string, timeStr?: string): string {
  const d = combineDateAndTime(dateStr, timeStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString();
}

export function getTodayLocalDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysLocalDate(baseDate: string, days: number): string {
  const d = combineDateAndTime(baseDate, '12:00:00');
  if (Number.isNaN(d.getTime())) return baseDate;
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function calculateDuration(pickupDate: string, returnDate: string): number {
  if (!pickupDate || !returnDate) return 0;
  try {
    const days = differenceInDays(parseISO(returnDate), parseISO(pickupDate));
    return Math.max(days, 1);
  } catch {
    return 0;
  }
}

/**
 * Exact timestamp overlap check:
 * existing.pickup_at < new.return_at AND existing.return_at > new.pickup_at
 */
export function isTimestampOverlap(
  existingPickupMs: number,
  existingReturnMs: number,
  newPickupMs: number,
  newReturnMs: number,
): boolean {
  if (
    Number.isNaN(existingPickupMs) ||
    Number.isNaN(existingReturnMs) ||
    Number.isNaN(newPickupMs) ||
    Number.isNaN(newReturnMs)
  ) {
    return false;
  }
  return existingPickupMs < newReturnMs && existingReturnMs > newPickupMs;
}

export function isDateOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string,
): boolean {
  const a1 = startOfDay(parseISO(startA));
  const a2 = startOfDay(parseISO(endA));
  const b1 = startOfDay(parseISO(startB));
  const b2 = startOfDay(parseISO(endB));

  return (isBefore(a1, b2) || isEqual(a1, b2)) && (isAfter(a2, b1) || isEqual(a2, b1));
}

export function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function getInitials(name: string): string {
  return name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .substring(0, 2);
}

export function cn(...classes: unknown[]): string {
  return classes.filter(Boolean).join(' ');
}

export function getCurrentMonthRange(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return {
    start: format(start, 'yyyy-MM-dd'),
    end: format(end, 'yyyy-MM-dd'),
  };
}

export function debounce<T extends (...args: unknown[]) => void>(fn: T, delay: number): T {
  let timer: ReturnType<typeof setTimeout>;
  return ((...args: unknown[]) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  }) as T;
}

export function compressImage(
  file: File,
  maxWidth = 1200,
  maxHeight = 1200,
  quality = 0.75,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(event.target?.result as string);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(event.target?.result as string);
    };
    reader.onerror = (error) => reject(error);
  });
}
