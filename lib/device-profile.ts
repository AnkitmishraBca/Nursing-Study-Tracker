/**
 * Multi-profile (bina login) — har profile ka data bilkul alag.
 *
 * localStorage layout:
 *   nt:profiles                       -> [{ id, name, createdAt }]
 *   nt:profile:active                 -> 'default' | 'p_xxxxxxxx'
 *   nt:data:<profileId>:<label>       -> us profile ka data (state / timer / waste …)
 *
 * Store me usage (same rehta hai, sirf ek line):
 *   const STATE_KEY = dataKey('nst-state-v1');   // -> nt:data:default:nst-state-v1
 *   const TIMER_KEY = dataKey('nst-timer-v1');
 *   const WASTE_KEY = dataKey('nst-waste-v1');
 *
 * IMPORTANT: `label` hi pass karna hai (jaise 'nst-state-v1'). Profile khud active
 * profile se aata hai. Pehle is function me label ko profileId samajh liya gaya tha,
 * isliye saare profile ek hi key use kar rahe the — ab fix hai.
 *
 * Purana data (plain 'nst-state-v1') automatic migrate ho jaata hai — kuch nahi karna.
 */

export type Profile = { id: string; name: string; createdAt: number };

const INDEX_KEY = 'nt:profiles';
const ACTIVE_KEY = 'nt:profile:active';
export const DATA_PREFIX = 'nt:data:';

const isBrowser = () => typeof window !== 'undefined' && !!window.localStorage;

function read<T>(key: string, fallback: T): T {
  if (!isBrowser()) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.error('[profile] save fail', e);
  }
}

function randomId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return 'p_' + c.randomUUID().slice(0, 8);
  return 'p_' + Math.random().toString(36).slice(2, 10);
}

/* ------------------------------- profiles ------------------------------- */

export function listProfiles(): Profile[] {
  const list = read<Profile[]>(INDEX_KEY, []);
  if (Array.isArray(list) && list.length > 0) return list;
  const first: Profile = { id: 'default', name: 'Mera plan', createdAt: Date.now() };
  write(INDEX_KEY, [first]);
  write(ACTIVE_KEY, first.id);
  return [first];
}

export function getActiveProfileId(): string {
  if (!isBrowser()) return 'default';
  const profiles = listProfiles();
  const active = read<string>(ACTIVE_KEY, 'default');
  return profiles.some((p) => p.id === active) ? active : profiles[0].id;
}

export function getActiveProfile(): Profile {
  const id = getActiveProfileId();
  const profiles = listProfiles();
  return profiles.find((p) => p.id === id) ?? profiles[0];
}

/**
 * Store ke liye key: `dataKey('nst-state-v1')` -> `nt:data:default:nst-state-v1`.
 * Pehli baar chalne par purana plain key ('nst-state-v1') automatic copy ho jaata hai,
 * taaki tumhara existing data gayab na ho.
 */
export function dataKey(label?: string): string {
  const id = getActiveProfileId();
  const key = DATA_PREFIX + id + (label ? ':' + label : '');
  if (isBrowser() && label) legacyCopyForDefault(label, key);
  return key;
}

/** purana plain key -> naya profile key (sirf default profile, sirf ek baar) */
function legacyCopyForDefault(label: string, newKey: string) {
  try {
    if (getActiveProfileId() !== 'default') return;
    if (window.localStorage.getItem(newKey)) return; // already hai
    const old = window.localStorage.getItem(label);
    if (old) window.localStorage.setItem(newKey, old);
  } catch {
    /* ignore */
  }
}

function keyPrefix(profileId: string): string {
  return DATA_PREFIX + profileId;
}

/** Us profile ke saare data keys (state/timer/waste/…) */
function keysOfProfile(profileId: string): string[] {
  if (!isBrowser()) return [];
  const prefix = keyPrefix(profileId);
  const out: string[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && (k === prefix || k.startsWith(prefix + ':'))) out.push(k);
    }
  } catch {
    /* ignore */
  }
  return out;
}

export function createProfile(name: string): Profile {
  const profiles = listProfiles();
  const profile: Profile = { id: randomId(), name: name.trim() || 'Naya profile', createdAt: Date.now() };
  write(INDEX_KEY, [...profiles, profile]);
  return profile;
}

export function renameProfile(id: string, name: string) {
  write(
    INDEX_KEY,
    listProfiles().map((p) => (p.id === id ? { ...p, name: name.trim() || p.name } : p))
  );
}

/** Profile + uska poora data delete. Last profile delete nahi hota. */
export function deleteProfile(id: string): boolean {
  const profiles = listProfiles();
  if (profiles.length <= 1) return false;
  if (isBrowser()) {
    keysOfProfile(id).forEach((k) => {
      try {
        window.localStorage.removeItem(k);
      } catch {
        /* ignore */
      }
    });
  }
  const left = profiles.filter((p) => p.id !== id);
  write(INDEX_KEY, left);
  if (read<string>(ACTIVE_KEY, '') === id) write(ACTIVE_KEY, left[0].id);
  return true;
}

/** Switch karke reload — store naye keys se fresh load hoga. */
export function switchProfile(id: string) {
  write(ACTIVE_KEY, id);
  if (isBrowser()) window.location.reload();
}

/* --------------------------- export / import ---------------------------- */

type ExportPayload = {
  v: 2;
  name: string;
  exportedAt: string;
  /** label -> raw localStorage string (nst-state-v1 etc.) */
  data: Record<string, string>;
};

/** Poora profile data ek code (base64) me — dusre phone me paste kar sakte ho. */
export function exportProfileCode(profileId: string = getActiveProfileId()): string {
  if (!isBrowser()) return '';
  const profile = listProfiles().find((p) => p.id === profileId) ?? getActiveProfile();
  const prefix = keyPrefix(profileId);
  const data: Record<string, string> = {};
  keysOfProfile(profileId).forEach((k) => {
    const label = k === prefix ? 'state' : k.slice(prefix.length + 1);
    const raw = window.localStorage.getItem(k);
    if (raw !== null) data[label] = raw;
  });
  const payload: ExportPayload = {
    v: 2,
    name: profile.name,
    exportedAt: new Date().toISOString(),
    data,
  };
  const json = JSON.stringify(payload);
  // unicode-safe base64 (bade data par stack overflow na ho, isliye chunked)
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(bin);
}

/** Import karke NAYA profile banao (purana data safe rehta hai). */
export function importProfileCode(code: string): Profile {
  const bin = atob(code.trim());
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as ExportPayload;

  const profile = createProfile((parsed.name || 'Imported') + ' (imported)');
  const prefix = keyPrefix(profile.id);
  Object.entries(parsed.data || {}).forEach(([label, raw]) => {
    const key = label === 'state' ? prefix : `${prefix}:${label}`;
    try {
      window.localStorage.setItem(key, raw);
    } catch {
      /* ignore */
    }
  });
  return profile;
}

/* ------------------------------ migration ------------------------------- */

/**
 * Purana data (plain key) naye profile system me le aao — manual version.
 * Store ke dataKey() se automatic bhi ho jaata hai, ye sirf backup/extra hai.
 */
export function migrateLegacyKey(legacyKey: string): boolean {
  if (!isBrowser()) return false;
  const legacy = window.localStorage.getItem(legacyKey);
  if (!legacy) return false;
  const target = keyPrefix('default') + ':' + legacyKey;
  if (!window.localStorage.getItem(target)) window.localStorage.setItem(target, legacy);
  return true;
}
