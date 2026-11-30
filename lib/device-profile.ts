/**
 * Multi-profile (bina login) — har profile ka data bilkul alag.
 *
 * Idea:
 *   localStorage me ek "profile index" + har profile ka apna data key.
 *     nt:profiles        -> [{ id, name, createdAt }]
 *     nt:profile:active  -> 'p_a1b2c3'
 *     nt:data:p_a1b2c3   -> us profile ka poora app data (tumhara store yahi key use kare)
 *
 *   Profile switch = active id badalna + page reload (store nayi key se load ho jaata hai).
 *
 * Dost ko app de rahe ho?
 *   - Uske phone/browser me app kholega -> uska localStorage khali -> uske apne profiles,
 *     tumhara data use nahi milega (automatic isolation).
 *   - Tumhara phone use kar raha hai? -> Settings me "Naya profile" banao (jaise "Guest"),
 *     uska data alag rahega. Wapas apna profile select karo -> tumhara data wapas.
 *
 * SSR safe: server par localStorage nahi hota, isliye sab functions 'default' dete hain.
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
  const c = globalThis.crypto;
  if (c && 'randomUUID' in c) return 'p_' + c.randomUUID().slice(0, 8);
  return 'p_' + Math.random().toString(36).slice(2, 10);
}

/* ------------------------------- profiles ------------------------------- */

export function listProfiles(): Profile[] {
  const list = read<Profile[]>(INDEX_KEY, []);
  if (list.length > 0) return list;
  // pehli baar: default profile banao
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
  return listProfiles().find((p) => p.id === id) as Profile;
}

/** Tumhara store persist me yahi key use kare: `name: dataKey()` */
export function dataKey(profileId: string = getActiveProfileId()): string {
  return DATA_PREFIX + profileId;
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

/** Profile + uska data dono delete. Last profile delete nahi hota. */
export function deleteProfile(id: string): boolean {
  const profiles = listProfiles();
  if (profiles.length <= 1) return false;
  if (isBrowser()) window.localStorage.removeItem(DATA_PREFIX + id);
  const left = profiles.filter((p) => p.id !== id);
  write(INDEX_KEY, left);
  if (read<string>(ACTIVE_KEY, '') === id) write(ACTIVE_KEY, left[0].id);
  return true;
}

/** Switch karke reload — store naye data key se fresh load hoga. */
export function switchProfile(id: string) {
  write(ACTIVE_KEY, id);
  if (isBrowser()) window.location.reload();
}

/* --------------------------- export / import ---------------------------- */

/** Poora profile data ek code (base64) me — dusre phone me paste kar sakte ho. */
export function exportProfileCode(profileId: string = getActiveProfileId()): string {
  if (!isBrowser()) return '';
  const data = window.localStorage.getItem(DATA_PREFIX + profileId) ?? '{}';
  const payload = JSON.stringify({
    v: 1,
    name: getActiveProfile().name,
    exportedAt: new Date().toISOString(),
    data: JSON.parse(data),
  });
  // unicode-safe base64
  return btoa(unescape(encodeURIComponent(payload)));
}

/** Import karke NAYA profile banao (purana data safe rehta hai). */
export function importProfileCode(code: string): Profile {
  const json = decodeURIComponent(escape(atob(code.trim())));
  const parsed = JSON.parse(json) as { name?: string; data?: unknown };
  const profile = createProfile((parsed.name || 'Imported') + ' (imported)');
  write(DATA_PREFIX + profile.id, parsed.data ?? {});
  return profile;
}

/* ------------------------------ migration ------------------------------- */

/**
 * Purana data (ek hi key me) naye profile system me le aao.
 * Apni purani persist key ka naam daalo, e.g.:
 *   migrateLegacyKey('study-tracker-storage')  // ya jo bhi tumhare store me `name:` tha
 * Ek baar chalao, phir dekh lo data aa gaya.
 */
export function migrateLegacyKey(legacyKey: string): boolean {
  if (!isBrowser()) return false;
  const legacy = window.localStorage.getItem(legacyKey);
  if (!legacy) return false;
  const target = dataKey('default');
  if (!window.localStorage.getItem(target)) window.localStorage.setItem(target, legacy);
  return true;
}
