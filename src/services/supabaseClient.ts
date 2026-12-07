import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  normalizeSupabaseUrl,
  normalizeSupabaseAnonKey,
  formatSupabaseNetworkError,
} from '../utils/pinSecurity';

// Environment variables (compiled at build time from .env / Vercel Env Vars) or localStorage saved credentials
const RAW_ENV_URL = (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_SUPABASE_URL) || '';
const RAW_ENV_ANON_KEY = (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_SUPABASE_ANON_KEY) || '';

const ENV_URL = normalizeSupabaseUrl(RAW_ENV_URL);
const ENV_ANON_KEY = normalizeSupabaseAnonKey(RAW_ENV_ANON_KEY);

const SUPABASE_CONFIG_KEY = 'bazarbd_supabase_config_v1';

let supabaseInstance: SupabaseClient | null = null;
let cachedCredKey = '';

export function getSupabaseCredentials(): {
  url: string;
  anonKey: string;
  isConfigured: boolean;
  fromEnv: boolean;
  fromDefault: boolean;
} {
  // 1. Check user-saved localStorage config or explicit disable override first
  try {
    const saved = localStorage.getItem(SUPABASE_CONFIG_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.disabled === true) {
        return {
          url: '',
          anonKey: '',
          isConfigured: false,
          fromEnv: false,
          fromDefault: false,
        };
      }
      const savedUrl = normalizeSupabaseUrl(parsed?.supabaseUrl);
      const savedKey = normalizeSupabaseAnonKey(parsed?.supabaseAnonKey);
      if (savedUrl && savedKey) {
        return {
          url: savedUrl,
          anonKey: savedKey,
          isConfigured: true,
          fromEnv: false,
          fromDefault: false,
        };
      }
    }
  } catch (e) {
    console.error(e);
  }

  // 2. Build-time env vars (Vercel Env Vars / .env) — automatically active after cookie clears
  if (ENV_URL && ENV_ANON_KEY) {
    return {
      url: ENV_URL,
      anonKey: ENV_ANON_KEY,
      isConfigured: true,
      fromEnv: true,
      fromDefault: false,
    };
  }

  return {
    url: '',
    anonKey: '',
    isConfigured: false,
    fromEnv: false,
    fromDefault: false,
  };
}

export function clearLocalSupabaseConfig() {
  try {
    if (ENV_URL || ENV_ANON_KEY) {
      localStorage.setItem(SUPABASE_CONFIG_KEY, JSON.stringify({ disabled: true }));
    } else {
      localStorage.removeItem(SUPABASE_CONFIG_KEY);
    }
  } catch (e) {
    console.error(e);
  }
  resetSupabaseClientCache();
}

export function getSupabaseEnvDiagnostics(): {
  hasRawEnvUrl: boolean;
  hasValidEnvUrl: boolean;
  hasEnvKey: boolean;
  fromEnv: boolean;
  fromDefault: boolean;
  isConfigured: boolean;
  host: string;
} {
  const creds = getSupabaseCredentials();
  let host = '';
  if (creds.url) {
    try {
      host = new URL(creds.url).hostname;
    } catch {
      host = '';
    }
  }
  return {
    hasRawEnvUrl: Boolean(RAW_ENV_URL && String(RAW_ENV_URL).trim()),
    hasValidEnvUrl: Boolean(ENV_URL),
    hasEnvKey: Boolean(ENV_ANON_KEY),
    fromEnv: creds.fromEnv,
    fromDefault: creds.fromDefault,
    isConfigured: creds.isConfigured,
    host,
  };
}

export function resetSupabaseClientCache() {
  supabaseInstance = null;
  cachedCredKey = '';
}

export function getSupabaseClient(): SupabaseClient | null {
  const { url, anonKey, isConfigured } = getSupabaseCredentials();
  if (!isConfigured) return null;

  const key = `${url}::${anonKey}`;
  if (!supabaseInstance || cachedCredKey !== key) {
    try {
      supabaseInstance = createClient(url, anonKey);
      cachedCredKey = key;
    } catch (e) {
      console.error('Failed to initialize Supabase client:', e);
      return null;
    }
  }
  return supabaseInstance;
}

export async function testSupabaseConnection(
  rawUrl: string,
  rawAnonKey: string
): Promise<{ success: boolean; message: string; tablesExist: boolean }> {
  const url = normalizeSupabaseUrl(rawUrl);
  const anonKey = normalizeSupabaseAnonKey(rawAnonKey);
  if (!url || !anonKey) {
    return {
      success: false,
      message: 'সঠিক Supabase Project URL (https://...supabase.co) এবং Anon/Publishable Key প্রদান করুন।',
      tablesExist: false,
    };
  }

  try {
    const tempClient = createClient(url, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    // Probe bazarbd_kv_store first
    const { error } = await tempClient.from('bazarbd_kv_store').select('key').limit(1);

    if (error) {
      if (
        error.code === '42P01' ||
        error.code === 'PGRST205' ||
        error.message.includes('does not exist') ||
        error.message.includes('Could not find the table')
      ) {
        return {
          success: true,
          message: 'Supabase প্রজেক্টে কানেক্ট হয়েছে! তবে bazarbd_kv_store টেবিল এখনো তৈরি হয়নি। নিচের SQL স্ক্রিপ্টটি কপি করে Supabase SQL Editor-এ Run করুন।',
          tablesExist: false,
        };
      }
      return {
        success: false,
        message: formatSupabaseNetworkError(error.message),
        tablesExist: false,
      };
    }

    return {
      success: true,
      message: 'Supabase কানেকশন ও স্থায়ী ডাটাবেজ টেবিল (bazarbd_kv_store) সফলভাবে সংযুক্ত হয়েছে!',
      tablesExist: true,
    };
  } catch (err: any) {
    return {
      success: false,
      message: formatSupabaseNetworkError(err),
      tablesExist: false,
    };
  }
}

