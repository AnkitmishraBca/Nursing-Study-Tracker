import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { attachDatabasePool } from '@vercel/functions';
import * as schema from './schema';

const connectionString = process.env.DATABASE_URL;
const looksReal = Boolean(connectionString && connectionString.startsWith('postgres') && !connectionString.includes('[') && !connectionString.includes('<'));

/** Cloud sync stays off until a real Supabase PostgreSQL URL is present. */
export const isDbConfigured = looksReal;

export class DatabaseTimeoutError extends Error {
  constructor(message: string) { super(message); this.name = 'DatabaseTimeoutError'; }
}

/**
 * node-postgres does not pipeline concurrent SQL statements like postgres.js.
 * Reuse a small module-scope pool in Fluid Compute and let Vercel close idle
 * connections before an instance is suspended.
 */
const pool = isDbConfigured ? new Pool({
  connectionString,
  max: 3,
  idleTimeoutMillis: 5_000,
  connectionTimeoutMillis: 5_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 5_000,
  statement_timeout: 12_000,
  ssl: { rejectUnauthorized: false },
}) : null;

if (pool) {
  pool.on('error', (error: NodeJS.ErrnoException) => {
    // Avoid logging DATABASE_URL or credentials; retain the useful network code.
    console.error('[db] idle pool client error', error.code ?? error.name, error.message);
  });
  attachDatabasePool(pool);
}

const db = pool ? drizzle(pool, { schema }) : null;
export type Database = NonNullable<typeof db>;

export function getDb(): Database | null {
  return db;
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

function errorText(error: unknown): string {
  const pieces: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current === 'object') {
      const value = current as { code?: unknown; message?: unknown; cause?: unknown };
      if (value.code) pieces.push(String(value.code));
      if (value.message) pieces.push(String(value.message));
      current = value.cause;
    } else {
      pieces.push(String(current));
      break;
    }
  }
  return pieces.join(' ');
}

function isRetryable(error: unknown): boolean {
  return error instanceof DatabaseTimeoutError || /CONNECTION_DESTROYED|CONNECTION_CLOSED|ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|socket hang up|connection terminated|connection timeout|server closed the connection|08[0-9A-Z]{3}|57P01/i.test(errorText(error));
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Liveness preflight + bounded operation, retrying one time on transient network failures. */
export async function runWithDb<T>(operation: (database: Database) => Promise<T>): Promise<T> {
  if (!pool || !db) throw new Error('DATABASE_URL is not configured');
  let lastError: unknown;
  const deadline = Date.now() + 17_500;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const remaining = () => Math.max(1, deadline - Date.now());
      await withTimeout(pool.query('SELECT 1').then(() => undefined), Math.min(5_000, remaining()), 'Database liveness check');
      return await withTimeout(operation(db), Math.min(12_000, remaining()), 'Database operation');
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === 1 || Date.now() >= deadline) break;
      await pause(250);
    }
  }
  if (lastError instanceof Error) throw lastError;
  throw new Error('Database operation failed');
}
