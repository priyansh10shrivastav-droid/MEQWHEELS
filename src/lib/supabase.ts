import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey);

if (!isSupabaseConfigured) {
  console.info(
    '[MEQ Wheels] Supabase environment variables not fully configured. Operating in local repository mode.',
  );
}

const REQUEST_TIMEOUT_MS = 2000;
const OFFLINE_COOLDOWN_MS = 60000;
let offlineUntil = 0;

/**
 * Resilient fetch wrapper for Supabase so blocked/offline networks never hang the UI indefinitely.
 */
async function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (Date.now() < offlineUntil) {
    throw new Error('Supabase temporarily unreachable — operating on local cache');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  if (init?.signal) {
    if (init.signal.aborted) {
      controller.abort();
    } else {
      init.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
  }

  try {
    const response = await fetch(input, {
      ...init,
      signal: controller.signal,
    });
    return response;
  } catch (err) {
    offlineUntil = Date.now() + OFFLINE_COOLDOWN_MS;
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function resetSupabaseOfflineState(): void {
  offlineUntil = 0;
}

// Client configuration — keys are read exclusively from environment variables
export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabasePublishableKey || 'placeholder-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
    global: {
      fetch: fetchWithTimeout,
    },
  },
);
