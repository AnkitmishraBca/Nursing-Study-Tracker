# Live App Audit — 22 Nov 2026
**App:** https://nursing-study-tracker.vercel.app
**Kya check kiya:** saare routes, headers, favicon/manifest, login flow, DB connectivity (real requests se, guess nahi)

---

## ✅ Jo sahi chal raha hai

| Check | Result |
|---|---|
| Middleware protection | `/`, `/settings`, `/subjects`, `/progress`, `/calendar`, `/notes`, `/doubt-solver`, `/panic-revision`, `/health` → sab `307 → /login?next=…` |
| API protection | `/api/*` bina cookie → `401 JSON` (redirect nahi, isliye fetch nahi tootega) |
| **Database connection** | ✅ Chal raha hai — `POST /api/auth/login` ne `401 "Galat password"` diya (500 nahi). Matlab `pg` connect + query dono theek, aur password bhi set hai |
| Auth API deployed | `/api/auth/diagnose` → `401` (my message), `/api/auth/bootstrap` → `503`, `/api/auth/session` → JSON |
| Login page code | Live JS chunk me naya UI hai (`Ruk ja bhai`, `Token se Login`, `Pehla password`) |
| HSTS | `strict-transport-security: max-age=63072000; includeSubDomains; preload` ✅ |
| Manifest | `/manifest.webmanifest` → `200` (middleware ise block nahi kar raha) |

---

## 🔴 Problem 1 — Login page app shell ke andar khul raha tha + "Loading…" flash *(FIXED in v3)*

**Evidence (live HTML):** `/login` ke server HTML me ye text tha:
```
BSc Nursing & NORCET Study Tracker … Dashboard Subjects Calendar Progress … Settings
XP 0  Streak 0 din … Loading…  Made by 💖 Ankit  Phase 4 • AI study tracker
```
Naam ka "Token se Login" / "Password se Login" HTML me **0 baar** tha — par JS chunk me maujood tha.
Matlab: page client par render ho raha tha, par **SSR me app ka nav + footer + "Loading…"** dikh raha tha.

**2 wajah:**
1. `app/layout.tsx` har route ko app shell (nav + bottom bar + footer) me wrap karta hai — login bhi usi ke andar.
2. Mera v2 page `useSearchParams()` use kar raha tha → SSR par sirf `<Suspense>` ka "Loading…" fallback chhapta hai.

**Fix (v3, `app/login/page.tsx`):**
- `useSearchParams` hata diya (`window.location.search` se `next` padha) → **poora form server HTML me** aata hai.
- Page ab **full-screen fixed overlay** hai (`position:fixed; inset:0; z-index:2147483000`) → tumhare layout ka nav/footer login ke **peeche** chhup jaata hai. **Layout chhedne ki zaroorat nahi.**
- Body scroll lock + `<noscript>` message add kiya.

**Verify (local build par):** SSR HTML me `Ruk ja bhai` = 1, `Token se Login` = 1, `Loading…` = **0** ✅

---

## 🔴 Problem 2 — `SETUP_KEY` production env me nahi hai

**Evidence:**
```
POST /api/auth/bootstrap → 503
"SETUP_KEY env var set nahi hai. Vercel → Settings → Environment Variables me SETUP_KEY daal…"
```
Aur `/api/auth/diagnose?key=…` bhi isi wajah se nahi khulega (uska guard SETUP_KEY hai).

**Iska matlab:** ya tumne setup ke baad `SETUP_KEY` hata diya (main ne suggest kiya tha, theek hai) — ya wo env var kisi aur scope/naam se save hua.

**Kyun phir bhi rakhna chahiye:**
- `SETUP_KEY` sirf tab kaam karta hai jab **na token na password** ho → normally dead hota hai, risk nahi.
- Iske bina **diagnose endpoint** (DB debug) use nahi kar sakta.

**Fix:** Vercel → Settings → Env Vars → `SETUP_KEY` add karo (Production + Preview + Development) → Redeploy.

**Emergency recovery (agar password + token dono bhool jaye):** Supabase SQL Editor:
```sql
update public.app_security
   set password_hash = null, current_token = null
 where id = 1;
```
Ab `/login` par "Pehla password" card aa jayega (SETUP_KEY se).

---

## 🟠 Problem 3 — `logo.png` = **1.6 MB** (1254×1254) favicon + apple-icon + PWA icon ke liye

**Evidence:** `GET /logo.png` → `200`, `content-length: 1645141` (1.6 MB).
Aur `/login` ke HTML me:
```html
<link rel="icon" href="/logo.png" sizes="1024x1024" />
<link rel="apple-touch-icon" href="/logo.png" />
manifest icons → "/logo.png" (1024x1024) ×2
```
Matlab **har naye visitor par 1.6 MB sirf ek chhote icon ke liye** download hota hai (mobile data + slow 3G par bura).

**Fix — ready-made optimized icons `public-optimized-icons/` folder me hain:**

| File | Size | Kahan use karo |
|---|---|---|
| `icon-192.png` | 67 KB | `<link rel="icon">`, manifest 192 |
| `icon-512.png` (quantized) | **55 KB** | manifest 512 + maskable |
| `apple-touch-icon.png` | 60 KB | iOS home screen |
| `favicon.ico` | 11 KB | `/favicon.ico` (abhi 404 tha) |
| `icon-512.webp` | 61 KB | optional |

**Kaise lagao:**
1. Ye files `public/` me copy karo (`public/icon-192.png` etc.).
2. `public/manifest.webmanifest` ko folder wali nayi file se replace karo.
3. Layout ke icon links badlo:
```tsx
<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
```
**Result:** ~1.6 MB → ~55 KB (≈96% kam).

---

## 🟠 Problem 4 — Security headers missing

**Evidence (`/login` response headers):** sirf `strict-transport-security` mila. Ye **nahi** hain:
`Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`.
Aur ulta `access-control-allow-origin: *` HTML par laga hua hai (same-origin app ke liye bekaar + risky).

**Fix:** `next.config.security-headers.js` file me ready snippet hai — apne `next.config.js` me `headers()` merge kar do.
⚠️ Agar app browser se kisi external API (AI quiz / doubt-solver) ko call karta hai, to us domain ko CSP ki `connect-src` line me add karna.

---

## 🟡 Problem 5 — `/manifest.json` blocked tha, `/favicon.ico` 404

- `GET /manifest.json` → `307 → /login` (middleware). Tumhari app `manifest.webmanifest` use karti hai isliye **aaj** issue nahi, par koi bhi `manifest.json` mangne par login par redirect ho jaata.
- `GET /favicon.ico` → `404`.

**Fix ho gaya:** middleware matcher me `manifest.json`, `browserconfig.xml`, `favicon.ico` add kiye. + `favicon.ico` file di hai.

---

## 🟡 Problem 6 — `/robots.txt` 404, login page indexable

Personal app hai — Google me nahi aana chahiye. Do options:
1. `public/robots.txt`:
```
User-agent: *
Disallow: /
```
2. Ya `next.config.js` me `X-Robots-Tag: noindex, nofollow` (snippet me already hai).

---

## ⚪ Chhoti observations (abhi action optional)

| Observation | Note |
|---|---|
| `/api/auth/session` pehli call ~1.6s | cold start + DB roundtrip. Warm hone par ~100-300ms. |
| In-memory rate limiter | per serverless instance — hobby scale par theek, multi-instance par thoda leak. |
| 24h session fixed | sliding refresh nahi (spec ke mutabik). Chaho to "activity par extend" baad me add kar sakte ho. |
| `/login` `x-vercel-cache: HIT` | static page cache — sahi hai. |
| PWA offline | `sw.js` nahi hai, isliye offline mode nahi. Middleware ki wajah se offline par sab `/login` par jaayega — agar offline chahiye to Phase 6 me service worker + `/login` `start_url` handle karna padega. |

---

## Is round me kaunsi files badli (zip me)

| File | Change |
|---|---|
| `app/login/page.tsx` | **v3** — SSR-ready (no `useSearchParams`), full-screen overlay, `noscript` |
| `middleware.ts` | `manifest.json`, `favicon.ico`, `browserconfig.xml` exclusions |
| `public-optimized-icons/*` | naye optimized icons + `manifest.webmanifest` |
| `next.config.security-headers.js` | security headers snippet |
| `APP-AUDIT.md` | yahi report |

## Priority order (mera suggestion)

1. `app/login/page.tsx` + `middleware.ts` copy → push → Redeploy *(login screen theek)*
2. `public/` me optimized icons + manifest → push *(1.6MB bachao)*
3. `SETUP_KEY` env add → Redeploy *(diagnose + recovery)*
4. next.config security headers → push *(hardening)*
5. robots.txt / favicon *(5 minute ka kaam)*
