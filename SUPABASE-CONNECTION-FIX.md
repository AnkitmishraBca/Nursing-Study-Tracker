# "Database connect nahi hua" — exact reason kaise pakdein (Supabase + Vercel)

Build pass, SSL code me laga hua, SQL chala hua — **phir bhi** ye error aata hai to 6 hi wajah hoti hain.
Aur **5 me se 4 baar URL / env scope ka issue hota hai, code ka nahi.**

## Step 0 — Pehle exact reason pakdo (30 second)

Is round me ek diagnostic endpoint add kiya hai. Deploy ke baad browser me kholo:

```
https://nursing-study-tracker.vercel.app/api/auth/diagnose?key=<SETUP_KEY_KI_VALUE>
```

Ye JSON aayega jisme `findings` (kaunsa step fail hua) + `hints` (kya karna hai) hote hain:

| Step | Kya check karta hai |
|---|---|
| `1. env var` | Is **environment** (Production/Preview) me `DATABASE_URL` hai ya nahi |
| `2. URL parse` | host, port, user, sslmode (password masked) |
| `3. host type` | Supabase **direct** (IPv6-only!) vs **pooler** vs galat `https://` API URL |
| `4. DNS` | IPv4 mila ya sirf IPv6 (Vercel ko IPv4 chahiye) |
| `4b. sslmode` | URL ka `?sslmode=` strip hua ya nahi |
| `5. connect` | asli TCP+TLS+auth, exact error code ke saath |
| `6. role` | `current_user` kya hai (postgres role chahiye, anon nahi) |
| `7. table` | `public.app_security` hai ya nahi |
| `8. row` | `id=1` row + token/password set flags |
| `9. insert` | row insert (RLS permission test) |

**`ok: true` + sab PASS** = DB theek hai, problem kahin aur hai (tab `/login` par submit karke Vercel → Logs dekho).
**Koi step FAIL** = neeche us wajah ka fix karo.

---

## Wajah 1 (sabse common) — Env var sirf "Production" me hai, tu Preview URL khol raha hai

Vercel me 3 scopes hote hain: **Production / Preview / Development**. Agar tu
`nursing-study-tracker-git-main-....vercel.app` jaise **deployment URL** par login kar raha hai, wo **Preview** env use karta hai —
wahan `DATABASE_URL` nahi hai to exactly yahi error aata hai.

**Fix:** Vercel → Settings → Environment Variables → `DATABASE_URL` → Edit → **teeno** checkboxes tick → Save.
Phir **Redeploy** (env change purane deployment par apply nahi hota).

Diagnose me `"VERCEL_ENV": "preview"` + `has_DATABASE_URL: false` dikhe to 100% yahi hai.

---

## Wajah 2 — Supabase **direct** URL use ho raha hai (IPv6-only) ⚠️

`db.<project-ref>.supabase.co:5432` — ye host **sirf IPv6** deta hai. Vercel serverless me IPv6 nahi hota,
isliye connect `ETIMEDOUT` / `ENETUNREACH` se fail hota hai — SSL se koi lena-dena nahi.

**Fix:** Supabase Dashboard → **Connect** (top bar) → **Connection string** → **Session pooler** tab → URI copy:

```
postgresql://postgres.<project-ref>:<PASSWORD>@aws-1-<region>.pooler.supabase.com:5432/postgres
```

- `Session pooler` = port **5432** (recommended, `pg` ke saath sabse safe)
- `Transaction pooler` = port **6543** (chhota payload, par kuch drivers me prepared statement issue)
- User `postgres.<project-ref>` hota hai (sirf `postgres` nahi) — copy-paste me galti mat kar.

Diagnose me step 3 `DIRECT connection` bol dega to yahi wajah hai.

---

## Wajah 3 — `?sslmode=require` tumhari SSL setting ko override kar raha tha (code me fix ho gaya)

`pg` ke andar ye line chalti hai:

```js
config = Object.assign({}, config, parse(config.connectionString));
```

Yaani **connection string ka `ssl` humare explicitly diye `ssl: { rejectUnauthorized: false }` ko override kar deta hai.**
Aur pg 8.2x me `sslmode=require` ko **verify-full** maana jaata hai (certificate verification ON).

Isliye "SSL code me laga hua hai" kaafi nahi tha — URL jeet raha tha, aur handshake fail ho raha tha.

**Fix (is round me `lib/security/db.ts` me aaya):**

- `normalizeConnectionString()` URL se `sslmode` hata deta hai, phir SSL hum khud set karte hain
  (`{ rejectUnauthorized: false }`, localhost par off).
- Log me dikhega: `[phase5][pg] URL se ?sslmode hata diya (SSL hum khud set karte hain)`.

Isliye `lib/security/db.ts` ki **nayi version** copy karna zaroori hai. URL me `sslmode` chhod bhi sakte ho — ab dono chalega.

---

## Wajah 4 — Password galat / special character URL-encode nahi hua

- Password me `@ # $ : ? / %` ho to URL me encode karna padta hai (`@` → `%40`, `#` → `%23`, `$` → `%24`, `:` → `%3A`).
- Supabase password kabhi reset kiya to purana URL dead — **naya** copy karo.
- Diagnose me code `28P01` / `password authentication failed` aayega.

**Sabse aasan:** Supabase → Project Settings → Database → **Reset database password** → sirf letters+numbers ka password → naya pooler URL copy → Vercel env update → Redeploy.

---

## Wajah 5 — `DATABASE_URL` me "anon key" / API URL daal diya

- `https://xxxx.supabase.co` = **API URL**, Postgres URL nahi.
- `postgresql://postgres:<anon-or-service-key>@...` bhi galat — DB password chahiye, API key nahi.

Diagnose step 3 `Ye Supabase ka API URL lagta hai` ya connect par `28P01` dega.

---

## Wajah 6 — Row delete ki, par RLS insert block kar raha hai

Tumne `app_security` se `id=1` row delete ki — **theek kiya**, app khud dobara insert kar deta hai
(`getSecurityRow()` me `insert ... on conflict do nothing`). Par agar `DATABASE_URL` ka role table ka owner nahi hai
(ya RLS force hai), to insert fail hota hai → row banti hi nahi → `setupRequired` false → login submit par 500.

**Check:** diagnose step `9. insert` FAIL ho to:

```sql
-- Supabase SQL Editor
alter table public.app_security disable row level security;   -- test ke liye
insert into public.app_security (id, current_token, password_hash) values (1, null, null)
  on conflict (id) do nothing;
alter table public.app_security enable row level security;    -- wapas on
```

(Owner role `postgres` RLS ko bypass karta hai, isliye normally insert chal jaata hai — ye sirf safety check hai.)

---

## Kya kya update hua is round me (zip me naya hai)

| File | Change |
|---|---|
| `app/api/auth/diagnose/route.ts` | **NAYA** — poori DB diagnosis (SETUP_KEY ya session se protected) |
| `lib/security/db.ts` | `normalizeConnectionString()` — `sslmode` override bug ka permanent fix |
| `app/api/auth/login/route.ts` | error me ab pg `code` (jaise `ENOTFOUND`, `28P01`) + diagnose ka link |
| `middleware.ts` | `/api/auth/diagnose` public list me (route khud key se protected hai) |

---

## Deploy ke baad 4-step checklist

1. `lib/security/db.ts` + `app/api/auth/diagnose/route.ts` + `middleware.ts` + `app/api/auth/login/route.ts` push karo → Redeploy (bina build cache).
2. Vercel env me `DATABASE_URL` **teeno scopes** par, aur wo **pooler** URL ho.
3. Supabase me `06_phase5.sql` run (ek baar aur, safe hai).
4. `/api/auth/diagnose?key=<SETUP_KEY>` kholo — `ok: true` aaye. Uske baad `/login` → "Pehla password" card → `SETUP_KEY` + password → andar.

## Error code cheat sheet

| Code | Matlab | Fix |
|---|---|---|
| `ENOTFOUND` | host galat / DNS nahi mila | pooler host dobara copy kar (region galat ho sakta hai) |
| `ETIMEDOUT` / `ENETUNREACH` / `EHOSTUNREACH` | IPv6-only host ya firewall | pooler URL use kar |
| `ECONNREFUSED` | port galat | 5432 (session) / 6543 (transaction) |
| `28P01` | password galat | password reset → naya URL |
| `3D000` | database name galat | URL `/postgres` par khatam hona chahiye |
| `53300` | connections full | pooler port 6543 use kar, `max: 3` already hai |
| `SELF_SIGNED_CERT_IN_CHAIN` | SSL verify | nayi `db.ts` (sslmode strip) use kar |
| `42501` / `permission denied` | galat role / RLS | postgres DB password wala user use kar |
