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
    max: 1,
    connect_timeout: 10,
    idle_timeout: 10,
    max_lifetime: 60,
    keep_alive: 30,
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

/**
 * Check liveness, then perform the operation. Any failed/timeout attempt recycles
 * the singleton pool and retries once on a fresh postgres.js client. The route is
 * bounded so a dead pooler socket cannot leave the browser request pending forever.
 */
export async function runWithDb<T>(operation: (db: Database) => Promise<T>): Promise<T> {
  if (!isDbConfigured) throw new Error('DATABASE_URL is not configured');
  let lastError: unknown;
  const deadline = Date.now() + 13_000;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const remaining = () => Math.max(1, deadline - Date.now());
      const sql = getClient();
      await withTimeout(sql`SELECT 1`.then(() => undefined), Math.min(1500, remaining()), 'Database liveness check');
      return await withTimeout(operation(getDbInstance()), Math.min(6000, remaining()), 'Database operation');
    } catch (error) {
      lastError = error;
      await recycleDbClient();
    }
  }
  if (lastError instanceof Error) throw lastError;
  throw new Error('Database operation failed');
}
