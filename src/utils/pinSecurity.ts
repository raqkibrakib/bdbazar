/**
 * Pure security & normalization helpers for BazarBD persistence.
 * Works identically in both browser (Web Crypto API) and Node.js.
 */

const PIN_DOMAIN_SALT = 'bazarbd-pin-v1:';

export async function hashPin(pin: string): Promise<string> {
  const normalized = `${PIN_DOMAIN_SALT}${pin.trim()}`;
  const encoder = new TextEncoder();
  const data = encoder.encode(normalized);

  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  throw new Error('WebCrypto subtle digest is unavailable in this environment');
}

export function normalizeSupabaseUrl(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  let cleaned = raw.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!cleaned || cleaned.includes('your-project')) return '';

  // Recover cleanly if user accidentally pasted the URL multiple times (separated by spaces/newlines or concatenated)
  const parts = cleaned
    .split(/(?=https?:\/\/)/i)
    .map((p) => p.trim().replace(/^["']+|["']+$/g, '').replace(/\/+$/, ''))
    .filter(Boolean);

  let candidate = parts[0] || cleaned;
  if (!/^https?:\/\//i.test(candidate) && /^[a-z0-9-]+\.supabase\.(co|in|net)(\/.*)?$/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${pathname}`;
  } catch {
    return '';
  }
}

export function normalizeSupabaseAnonKey(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!cleaned || cleaned.includes('your-anon-key')) return '';

  // Recover if duplicated across lines/spaces
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => t === tokens[0])) {
    return tokens[0];
  }
  return tokens.join('');
}

export async function verifyPinHash(pin: string, expectedHash: string): Promise<boolean> {
  if (!pin || !expectedHash) return false;
  const candidateHash = await hashPin(pin);
  if (candidateHash.length !== expectedHash.length) return false;

  // Constant-time comparison
  let diff = 0;
  for (let i = 0; i < candidateHash.length; i++) {
    diff |= candidateHash.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  }
  return diff === 0;
}

export function sanitizeImageUrl(url: string | undefined, categoryId: string): string {
  if (
    !url ||
    url.includes('/src/assets/images/') ||
    url.includes('unsplash.com')
  ) {
    switch (categoryId) {
      case 'cat-fish':
        return '/images/fish.jpg';
      case 'cat-rice':
        return '/images/rice.jpg';
      case 'cat-meat':
        return '/images/meat.jpg';
      case 'cat-dairy':
        return '/images/dairy.jpg';
      case 'cat-oil':
        return '/images/oil.jpg';
      case 'cat-pulses':
        return '/images/pulses.jpg';
      case 'cat-fruits':
        return '/images/fruits.jpg';
      case 'cat-spices':
        return '/images/spices.jpg';
      default:
        return '/images/vegetables.jpg';
    }
  }
  return url;
}

export function validateNewPin(newPin: string, confirmPin: string): { valid: boolean; errorBn?: string; errorEn?: string } {
  const trimmed = newPin.trim();
  if (trimmed.length < 4) {
    return {
      valid: false,
      errorBn: 'নতুন পিন কোড কমপক্ষে ৪ ডিজিট বা অক্ষরের হতে হবে!',
      errorEn: 'New PIN must be at least 4 characters!',
    };
  }
  if (trimmed.length > 32) {
    return {
      valid: false,
      errorBn: 'পিন কোড সর্বোচ্চ ৩২ অক্ষরের হতে পারবে!',
      errorEn: 'PIN cannot exceed 32 characters!',
    };
  }
  if (newPin !== confirmPin) {
    return {
      valid: false,
      errorBn: 'নতুন পিন এবং কনফার্ম পিন মিলছে না!',
      errorEn: 'New PIN and Confirm PIN do not match!',
    };
  }
  return { valid: true };
}

export function formatSupabaseNetworkError(err: unknown): string {
  const rawMsg =
    typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err && typeof (err as any).message === 'string'
        ? (err as any).message
        : '';
  const status =
    err && typeof err === 'object' && 'status' in err ? Number((err as any).status) : 0;
  const code =
    err && typeof err === 'object' && 'code' in err && typeof (err as any).code === 'string'
      ? String((err as any).code)
      : '';
  const lower = rawMsg.toLowerCase();

  if (
    code === 'PGRST205' ||
    code === '42P01' ||
    lower.includes('pgrst205') ||
    lower.includes('bazarbd_kv_store') ||
    lower.includes('schema cache') ||
    lower.includes('could not find the table') ||
    lower.includes('does not exist')
  ) {
    return 'Supabase-এ "bazarbd_kv_store" টেবিলটি এখনো তৈরি হয়নি (অথবা Schema Cache রিফ্রেশ হয়নি)। প্রজেক্টের SQL Editor-এ SQL স্ক্রিপ্টটি পেস্ট করে Run দিন, তারপর আবার চেষ্টা করুন।';
  }

  if (
    status === 402 ||
    lower.includes('402') ||
    lower.includes('egress') ||
    lower.includes('quota') ||
    lower.includes('restricted') ||
    lower.includes('fair use')
  ) {
    return 'Supabase প্ল্যানের কোটা (Egress Exceeded / 402) শেষ হয়ে যাওয়ায় প্রজেক্টটি সাময়িকভাবে ব্লক করা হয়েছে। নতুন Supabase প্রজেক্ট ব্যবহার করুন অথবা প্ল্যান আপগ্রেড করুন।';
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('err_name_not_resolved') ||
    lower.includes('load failed') ||
    lower.includes('enotfound') ||
    lower.includes('fetch failed')
  ) {
    return 'Supabase সার্ভারে সংযোগ পাওয়া যায়নি (প্রজেক্ট URL বন্ধ/ডিলিট হয়ে থাকতে পারে অথবা কোটা 402-এর কারণে ব্লক আছে)। সঠিক ও সচল Supabase URL/Key ব্যবহার করুন।';
  }

  return rawMsg || 'Supabase সংযোগে অজানা ত্রুটি ঘটেছে।';
}

