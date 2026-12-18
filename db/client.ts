import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

const url = process.env.DATABASE_URL;
const looksReal = Boolean(url && url.startsWith('postgres') && !url.includes('[') && !url.includes('<'));

/** Cloud sync stays off until a real pooler URL is present. Local mode needs zero setup. */
export const isDbConfigured = looksReal;

type PgClient = ReturnType<typeof postgres>;
function createClient(): PgClient {
  return postgres(url!, {
    prepare: false, // required for Supabase transaction pooler
    ssl: 'require', // encrypt the PostgreSQL connection to Supabase
    max: 1,
    connect_timeout: 5,
    idle_timeout: 5,
    max_lifetime: 60,
    keep_alive: 5,
    fetch_types: false,
  });
}

let client: PgClient | null = null;
function getClient(): PgClient {
  client ??= createClient();
  return client;
}
function createDb() { return drizzle(getClient(), { schema }); }
let instance: ReturnType<typeof createDb> | null = null;

function getDbInstance() {
  if (!instance) instance = createDb();
  return instance;
}

export type Database = ReturnType<typeof getDbInstance>;
export class DatabaseTimeoutError extends Error {
  constructor(message: string) { super(message); this.name = 'DatabaseTimeoutError'; }
}

export function getDb(): Database | null {
  if (!isDbConfigured) return null;
  return getDbInstance();
}

/** Force-close the pooled socket and drop the cached Drizzle wrapper. */
export async function recycleDbClient(): Promise<void> {
  const old = client;
  client = null;
  instance = null;
  if (!old) return;
  try { await old.end({ timeout: 0 }); } catch { /* already closed / dead socket */ }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new DatabaseTimeoutError(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer!));
}

function isRetryableConnectionError(error: unknown): boolean {
  if (error instanceof DatabaseTimeoutError) return true;
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current === 'object') {
      const item = current as { code?: unknown; message?: unknown; cause?: unknown };
      if (item.code) parts.push(String(item.code));
      if (item.message) parts.push(String(item.message));
      current = item.cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return /CONNECTION_DESTROYED|CONNECTION_CLOSED|ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|socket hang up|connection terminated|database liveness check timed out|database operation timed out/i.test(parts.join(' '));
}

const retryDelay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * State sync gets a fresh one-request postgres.js client. This avoids reusing a
 * socket across Vercel suspension and keeps concurrent state requests from sharing
 * a max:1 connection. Transient connection/timeout errors retry once on a new client.
 */
export async function runWithDb<T>(operation: (db: Database) => Promise<T>): Promise<T> {
  if (!isDbConfigured) throw new Error('DATABASE_URL is not configured');
  let lastError: unknown;
  const deadline = Date.now() + 13_000;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let attemptClient: PgClient | null = null;
    let retrying = false;
    try {
      const remaining = () => Math.max(1, deadline - Date.now());
      // State requests use a fresh, single-use client so a socket retained across
      // Vercel suspension cannot be reused. Preflight and app queries share it.
      attemptClient = createClient();
      const db = drizzle(attemptClient, { schema });
      await withTimeout(attemptClient`SELECT 1`.then(() => undefined), Math.min(4000, remaining()), 'Database liveness check');
      return await withTimeout(operation(db), Math.min(7000, remaining()), 'Database operation');
    } catch (error) {
      lastError = error;
      if (!isRetryableConnectionError(error) || attempt === 1) break;
      retrying = true;
    } finally {
      if (attemptClient) {
        try { await attemptClient.end({ timeout: 0 }); } catch { /* connection already failed */ }
      }
    }
    if (retrying) await retryDelay(200);
  }
  if (lastError instanceof Error) throw lastError;
  throw new Error('Database operation failed');
}
