import { NextResponse, type NextRequest } from 'next/server';
import { Client } from 'pg';
import { lookup } from 'node:dns/promises';
import { getSession, safeEqual } from '@/lib/security/auth';
import { normalizeConnectionString } from '@/lib/security/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/auth/diagnose   (SETUP_KEY ya valid session zaroori)
 *
 * "Database connect nahi hua" ka ASLI reason batata hai — guess karne ki zaroorat nahi.
 * Kya karta hai:
 *   1. env var is environment me hai ya nahi (Production vs Preview!)
 *   2. URL parse: host / port / user / sslmode (password masked)
 *   3. host ka type: Supabase direct (IPv6-only!) vs pooler vs galat https URL
 *   4. DNS lookup -> sirf IPv6 address mile to Vercel connect nahi kar paayega
 *   5. asli connection try + exact error code (ENOTFOUND / 28P01 / ETIMEDOUT ...)
 *   6. table/row/RLS check
 *
 * Chalane ka tarika:
 *   https://<your-app>/api/auth/diagnose?key=<SETUP_KEY>
 */

const CONNECT_TIMEOUT_MS = 8000;

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label}: ${ms}ms me koi jawab nahi (network block / IPv6 issue)`)), ms)
    ),
  ]);
}

function readUrl(): string {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    ''
  );
}

function maskUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const pass = u.password ? '***' : '';
    return `${u.protocol}//${u.username}${pass ? ':' + pass : ''}@${u.host}${u.pathname}${u.search}`;
  } catch {
    return raw.replace(/:\/\/[^@]*@/, '://***@');
  }
}

type Finding = { ok: boolean; step: string; detail: string };

export async function GET(req: NextRequest) {
  // ---- auth: SETUP_KEY ya valid session ----
  const key = req.nextUrl.searchParams.get('key') || req.headers.get('x-setup-key') || '';
  const setupKey = process.env.SETUP_KEY || '';
  const session = await getSession(req, { checkEpoch: false });
  const keyOk = Boolean(setupKey) && safeEqual(key, setupKey);
  if (!session && !keyOk) {
    return NextResponse.json(
      { ok: false, error: 'diagnose chahiye: ?key=<SETUP_KEY> lagao (ya logged-in session cookie).' },
      { status: 401 }
    );
  }

  const findings: Finding[] = [];
  const hints: string[] = [];
  const env = {
    VERCEL_ENV: process.env.VERCEL_ENV || '(local)',
    NODE_ENV: process.env.NODE_ENV || '(unset)',
    REGION: process.env.VERCEL_REGION || '(unknown)',
    has_DATABASE_URL: Boolean(process.env.DATABASE_URL),
    has_POSTGRES_URL: Boolean(process.env.POSTGRES_URL),
    has_SESSION_SECRET: Boolean(process.env.SESSION_SECRET),
    has_SETUP_KEY: Boolean(setupKey),
  };

  const raw = readUrl();
  if (!raw) {
    findings.push({
      ok: false,
      step: '1. env var',
      detail: 'Is environment me DATABASE_URL / POSTGRES_URL mila hi nahi.',
    });
    hints.push(
      'Vercel → Settings → Environment Variables → DATABASE_URL ko **Production + Preview + Development** teeno par tick karke save kar, phir REDEPLOY kar (env change purane deployment par apply nahi hota).',
      'Agar tu preview deployment URL (xxx-git-main-xxx.vercel.app) khol raha hai, to wo "Preview" env use karta hai — wahan bhi var hona chahiye.'
    );
    return NextResponse.json({ ok: false, env, findings, hints }, { status: 200 });
  }

  findings.push({ ok: true, step: '1. env var', detail: `mila: ${maskUrl(raw)}` });

  // ---- 2. parse ----
  let host = '';
  let port = '';
  let user = '';
  let dbName = '';
  let search = '';
  try {
    const u = new URL(raw);
    host = u.hostname;
    port = u.port || '5432';
    user = decodeURIComponent(u.username || '');
    dbName = u.pathname.replace(/^\//, '') || '(blank)';
    search = u.search;
    findings.push({
      ok: true,
      step: '2. URL parse',
      detail: `host=${host} port=${port} user=${user} db=${dbName} search=${search || '(none)'}`,
    });
    if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') {
      findings.push({ ok: false, step: '2b. protocol', detail: `protocol ${u.protocol} galat hai` });
      hints.push('URL `postgresql://` se shuru hona chahiye, `https://` nahi.');
    }
    if (!u.password) {
      findings.push({ ok: false, step: '2c. password', detail: 'URL me password hi nahi hai' });
      hints.push('Supabase → Project Settings → Database → "Connection string → URI" se pura URL copy kar, `<password>` ko asli DB password se replace kar.');
    }
  } catch {
    findings.push({ ok: false, step: '2. URL parse', detail: 'URL parse nahi hua — password me @ # : ? jaise special chars hain?' });
    hints.push(
      'Password me special character ho (jaise @ # $ : ? /), to use percent-encode karna padta hai: @ → %40, # → %23, $ → %24, : → %3A, ? → %3F, / → %2F.',
      'Sabse aasan: Supabase me DB password reset karke sirf letters+numbers ka password rakho, phir naya URL copy karo.'
    );
    return NextResponse.json({ ok: false, env, findings, hints }, { status: 200 });
  }

  // ---- 3. host type ----
  const isDirect = /^db\.[a-z0-9]+\.supabase\.co$/i.test(host);
  const isPooler = /pooler\.supabase\.com$/i.test(host);
  const isHttpsUrl = /supabase\.co$/i.test(host) && !isDirect && !isPooler;

  if (isDirect) {
    findings.push({
      ok: false,
      step: '3. host type',
      detail: 'Supabase DIRECT connection (db.<ref>.supabase.co) — ye sirf IPv6 deta hai.',
    });
    hints.push(
      'Vercel serverless par direct `db.<ref>.supabase.co` kaam nahi karta (IPv6 nahi hota). Supabase → Connect → **Session pooler** (port 5432) ya **Transaction pooler** (port 6543) wala URI use kar. User `postgres.<project-ref>` hota hai, host `aws-1-<region>.pooler.supabase.com`.'
    );
  } else if (isPooler) {
    findings.push({ ok: true, step: '3. host type', detail: 'Supabase pooler (Supavisor) — sahi choice.' });
    if (port === '6543') {
      hints.push('Transaction pooler (6543) hai. Agar prepared-statement error aaye to port 5432 (Session pooler) try kar — db.ts waisa hi kaam karega.');
    }
  } else if (isHttpsUrl) {
    findings.push({ ok: false, step: '3. host type', detail: 'Ye Supabase ka API URL lagta hai, Postgres URL nahi.' });
    hints.push('Ye `https://<ref>.supabase.co` API URL hai. DB ke liye Project Settings → Database → Connection string ka `postgresql://...` URI chahiye.');
  } else {
    findings.push({ ok: true, step: '3. host type', detail: `custom/other host: ${host}` });
  }

  // ---- 4. DNS ----
  try {
    const addrs = await withTimeout(lookup(host, { all: true }), 5000, 'dns');
    const v4 = addrs.filter((a) => a.family === 4).map((a) => a.address);
    const v6 = addrs.filter((a) => a.family === 6).map((a) => a.address);
    findings.push({
      ok: v4.length > 0,
      step: '4. DNS',
      detail: `IPv4: ${v4.join(', ') || 'none'} | IPv6: ${v6.join(', ') || 'none'}`,
    });
    if (v4.length === 0) {
      hints.push('DNS par sirf IPv6 address hai → Vercel se TCP connect fail hoga. Pooler host (IPv4) use karo.');
    }
  } catch (err) {
    findings.push({ ok: false, step: '4. DNS', detail: (err as Error).message });
    hints.push('Host resolve nahi hua — hostname me typo? Supabase pooler host me region galat? Dashboard se dobara copy kar.');
  }

  // ---- 4b. sslmode (pg ka silent override) ----
  const { url: cleanUrl, hadSslmode } = normalizeConnectionString(raw);
  if (hadSslmode) {
    findings.push({
      ok: true,
      step: '4b. sslmode',
      detail: "URL me ?sslmode tha — code use hata kar khud ssl:{rejectUnauthorized:false} lagata hai (pg me URL param explicit ssl ko override kar deta hai).",
    });
  }

  // ---- 5. actual connect ----
  const client = new Client({
    connectionString: cleanUrl,
    ssl: host === 'localhost' || host === '127.0.0.1' ? undefined : { rejectUnauthorized: false },
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });

  let connected = false;
  try {
    const t0 = Date.now();
    await withTimeout(client.connect(), CONNECT_TIMEOUT_MS, 'connect');
    const ms = Date.now() - t0;
    connected = true;
    findings.push({ ok: true, step: '5. connect', detail: `TCP + TLS + auth OK (${ms}ms)` });

    const who = await client.query<{ current_user: string; version: string }>(
      'select current_user, version() as version'
    );
    findings.push({
      ok: true,
      step: '6. role',
      detail: `current_user=${who.rows[0].current_user} | ${String(who.rows[0].version).split(' ').slice(0, 2).join(' ')}`,
    });

    const tbl = await client.query<{ exists: boolean }>(
      `select exists (
         select 1 from information_schema.tables
          where table_schema = 'public' and table_name = 'app_security'
       ) as exists`
    );
    const tableExists = tbl.rows[0]?.exists === true;
    findings.push({
      ok: tableExists,
      step: '7. table',
      detail: tableExists ? 'public.app_security mil gaya' : 'public.app_security NAHI hai',
    });
    if (!tableExists) {
      hints.push('Supabase SQL Editor me `sql/06_phase5.sql` ka pura content Run kar.');
    }

    if (tableExists) {
      try {
        const row = await client.query(
          'select id, (current_token is not null) as t, (password_hash is not null) as p, updated_at from public.app_security where id = 1'
        );
        findings.push({
          ok: true,
          step: '8. row',
          detail: row.rows[0]
            ? `id=1 mila | token_set=${row.rows[0].t} password_set=${row.rows[0].p} updated_at=${row.rows[0].updated_at}`
            : 'id=1 row nahi hai (app khud insert karega)',
        });
      } catch (err) {
        findings.push({ ok: false, step: '8. row (SELECT)', detail: (err as Error).message });
      }

      // id=1 row missing ho to insert try (RLS ka pata chal jaayega)
      try {
        await client.query(
          `insert into public.app_security (id, current_token, password_hash)
           values (1, null, null) on conflict (id) do nothing`
        );
        findings.push({ ok: true, step: '9. insert', detail: 'id=1 row ensure ho gaya' });
      } catch (err) {
        const e = err as Error & { code?: string };
        findings.push({ ok: false, step: '9. insert', detail: `${e.code || ''} ${e.message}` });
        hints.push(
          'INSERT fail hua → DATABASE_URL ka role galat hai (Supabase "anon" key/role use ho raha hoga) ya RLS permission block kar raha hai. DB password wala `postgres` (ya `postgres.<ref>`) user use kar.'
        );
      }
    }
  } catch (err) {
    const e = err as Error & { code?: string; errno?: string };
    findings.push({
      ok: false,
      step: '5. connect',
      detail: `code=${e.code || e.errno || 'n/a'} | ${e.message}`,
    });

    const code = (e.code || '').toUpperCase();
    if (code === 'ENOTFOUND') {
      hints.push('Host nahi mila — hostname typo, ya direct `db.<ref>.supabase.co` instead of pooler, ya pooler region galat.');
    } else if (code === 'ECONNREFUSED') {
      hints.push('Port galat — Session pooler 5432, Transaction pooler 6543. `db.<ref>.supabase.co` 5432 par hi khulta hai (IPv6).');
    } else if (code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
      hints.push('Connect timeout / unreachable → 99% IPv6-only host. Pooler URL use kar (aws-1-<region>.pooler.supabase.com).');
    } else if (code === '28P01' || /password authentication failed/i.test(e.message)) {
      hints.push('Password galat. Supabase → Database → Reset database password → naya URL copy → Vercel env update → Redeploy.');
    } else if (code === '3D000') {
      hints.push('Database ka naam galat hai — `postgres` hona chahiye (URL ke end me `/postgres`).');
    } else if (/self[- ]signed|certificate/i.test(e.message)) {
      hints.push('SSL handshake issue — `?sslmode=require` URL se hata kar code wala `ssl: { rejectUnauthorized: false }` use kar.');
    } else if (/timeout/i.test(e.message)) {
      hints.push('Connection hi nahi bana — IPv6/pooler issue ya Supabase project paused. Dashboard → Project status dekho.');
    }
  } finally {
    try {
      await client.end();
    } catch {
      /* ignore */
    }
  }

  if (hints.length === 0 && connected) {
    hints.push('Sab kuch theek hai. Ab /login par password login ya token login try kar. Agar phir bhi 500 aaye to deployment ka Function log dekh (Vercel → Logs).');
  }

  return NextResponse.json(
    { ok: connected, env, findings, hints },
    { status: 200, headers: { 'cache-control': 'no-store' } }
  );
}
