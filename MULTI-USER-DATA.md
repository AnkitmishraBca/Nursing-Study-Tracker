# "Mera plan mujhe dikhe, dusre ko fresh mile" — bina login kaise karein

Tumhari demand exactly ye hai:
- Tum app use karo → **tumhara** study plan dikhe.
- Tum app kisi dost ko do → uska app **khali** ho, uska jo set kare wahi usko dikhe.

Ye **bina login** ke 3 tarikon se hota hai. Main ne live site check ki — tumhara data `localStorage` me hai,
cloud sync abhi band hai. Isliye:

| Situation | Aaj ka behaviour | Kya karna hai |
|---|---|---|
| Dost apne phone/laptop me URL kholta hai | ✅ **Automatic fresh** — uska browser khali, tumhara data uske paas nahi jaata | kuch nahi |
| Tum kisi ko **apna phone** dete ho | ❌ Usi browser ka data dikhega (tumhara) | Profile system (Option A) |
| Cloud sync on karna ho (`NEXT_PUBLIC_CLOUD_SYNC=true`) | ⚠️ Sab ek hi row me ja sakta hai → sabka data same | Per-device rows (Option B) |

---

## Option A (recommended) — Profiles: ek hi browser me alag-alag "user"

Files ready hain:

| File | Kya hai |
|---|---|
| `lib/device-profile.ts` | profile index + per-profile storage key + export/import code |
| `components/profile-panel.tsx` | Settings me lagne wala UI (switch / add / rename / delete / backup) |

### A1. Store ka persist key badlo (1 line)

Tumhare store me kahin aisa hoga (zustand persist):

```ts
persist(creator, {
  name: 'study-tracker-storage',   // <-- ye line
})
```

Isko banao:

```ts
import { dataKey } from '@/lib/device-profile';

persist(creator, {
  name: dataKey(),                  // har profile ka apna key: nt:data:p_xxxx
})
```

> `dataKey()` server par `'nt:data:default'` deta hai (localStorage nahi hota) — SSR safe hai.

### A2. Purana data migrate karo

Purana key `'study-tracker-storage'` tha to ek baar (console me ya kisi Settings button se):

```ts
import { migrateLegacyKey } from '@/lib/device-profile';
migrateLegacyKey('study-tracker-storage');   // purana data 'default' profile me copy ho jaayega
```

### A3. Settings me panel lagao

```tsx
import ProfilePanel from '@/components/profile-panel';
// …
<ProfilePanel />
```

### Result

- Settings me profiles ki list: `Mera plan` (active), `Guest`, …
- `+ Add` → naya profile → us par click → page reload → **bilkul khali app** (uska apna plan, XP, streak, notes).
- Wapas apna profile → tumhara sara data waise ka waisa.
- Dost ko phone dete waqt bas `Guest` profile select kar do. (Ya uske phone me URL kholo — usko automatically fresh milega.)

**Kyun ye safest hai:** koi server nahi, koi login nahi, data device se bahar nahi jaata.

---

## Option B — Cloud sync ho to: har device ka alag row

Aaj tumhare Supabase me shayad ek hi row hai (jaise `user_data` id=1). Wo **shared** ho jaata hai —
matlab jis-jis ke paas app khulega, sab ek hi data dekh sakte hain (agar sync on hai).

### B1. Table me device id add karo

```sql
-- ek device ka ek row
create table if not exists public.device_data (
  device_id  text primary key,
  data       jsonb not null default '{}'::jsonb,
  label      text,
  updated_at timestamptz not null default now()
);

alter table public.device_data enable row level security;
-- (koi policy nahi: sirf server-side DATABASE_URL se access)
```

### B2. Device id banao (bina login)

```ts
// lib/device-profile.ts me getActiveProfileId() already unique id deta hai.
// Purani sync table ke saath jodna ho:
export function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  let id = localStorage.getItem('nt:device-id');
  if (!id) {
    id = 'dev_' + (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2));
    localStorage.setItem('nt:device-id', id);
  }
  return id;
}
```

### B3. Har query me `device_id` lagao

```ts
// GALAT (aaj): sab ek hi row
await sql`update user_data set data = ${json} where id = 1`;

// SAHI: har device/ profile ka apna row
await sql`
  insert into device_data (device_id, data, updated_at)
  values (${deviceId}, ${json}, now())
  on conflict (device_id) do update
    set data = excluded.data, updated_at = now()
`;
```

### B4. Phone badla? "Sync code" se data le jao

Login nahi hai, to auth ka kaam ek **secret code** karta hai:
- Purane phone par Settings → "Backup / Export code" → code copy.
- Naye phone par Settings → "Import" → paste → usi device_id ke saath data load.
- `lib/device-profile.ts` ka `exportProfileCode()` / `importProfileCode()` exactly yahi karta hai (abhi local; cloud me bhejna ho to code ko DB me `sync_code` column me rakh do).

> ⚠️ Code kisi ko na do — jo code ke paas hai, wo data ke paas hai. (Yahi "password" hai.)

---

## Option C — Real multi-user (agar aage kabhi chahiye)

Supabase Auth (email magic link) + har table me `user_id` + RLS policy `auth.uid() = user_id`.
Ye **proper** hai (dost ko invite, tumhara data bilkul separate, cross-device sync automatic) — par ye wapas
"login" hi hai. Tum abhi login hata rahe ho, isliye iski zaroorat nahi. Jab app ko logon me distribute karna ho
tab karna.

---

## Meri sifarish (tumhare use-case ke liye)

1. **Ab:** login hatao (`REMOVE-LOGIN.md`) + **Option A** (profiles) lagao. Bas.
2. Cloud sync **band** rakho (`NEXT_PUBLIC_CLOUD_SYNC=false`) — tab tumhara data device se bahar hi nahi jaata,
   privacy apne aap 100%.
3. Phone change karna ho → export code / backup file se data le jao.

## Test kaise karein (2 minute)

| Test | Kaise | Expected |
|---|---|---|
| Dost ko fresh milega? | Incognito / dusra browser / dusra phone | Khali dashboard, 0 XP |
| Same phone, alag user? | Settings → `+ Add` → "Guest" → switch | Khali app; wapas apna profile → tumhara data |
| Data safe? | Profile switch ke baad wapas | XP/streak/notes waise ke waise |
| Refresh ke baad? | F5 | Active profile wahi rehta hai (`nt:profile:active`) |
