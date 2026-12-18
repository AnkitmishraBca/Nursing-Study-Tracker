import { Pool, type PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { attachDatabasePool } from '@vercel/functions';
import * as schema from './schema';

const connectionString = process.env.DATABASE_URL;
const looksReal = Boolean(connectionString && connectionString.startsWith('postgres') && !connectionString.includes('[') && !connectionString.includes('<'));
export const isDbConfigured = looksReal;

export class DatabaseTimeoutError extends Error {
  constructor(message: string) { super(message); this.name = 'DatabaseTimeoutError'; }
}

const pool = isDbConfigured ? new Pool({
  connectionString,
  max: 3,
  idleTimeoutMillis: 5_000,
  connectionTimeoutMillis: 3_500,
  keepAlive: true,
  keepAliveInitialDelayMillis: 5_000,
  statement_timeout: 6_500,
  ssl: { rejectUnauthorized: false },
}) : null;

if (pool) {
  pool.on('error', (error: NodeJS.ErrnoException) => {
    console.error('[db] idle pool client error', error.code ?? error.name, error.message);
  });
  attachDatabasePool(pool);
}

function createDb(client: Pool | PoolClient) {
  return drizzle(client, { schema });
}
const sharedDb = pool ? createDb(pool) : null;
export type Database = NonNullable<typeof sharedDb>;

export function getDb(): Database | null { return sharedDb; }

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
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current === 'object') {
      const item = current as { code?: unknown; message?: unknown; cause?: unknown };
      if (item.code) parts.push(String(item.code));
      if (item.message) parts.push(String(item.message));
      current = item.cause;
    } else { parts.push(String(current)); break; }
  }
  return parts.join(' ');
}

function isRetryable(error: unknown): boolean {
  return error instanceof DatabaseTimeoutError || /CONNECTION_DESTROYED|CONNECTION_CLOSED|ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|socket hang up|connection terminated|server closed the connection|08[0-9A-Z]{3}|57P01/i.test(errorText(error));
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Lease one pg client so preflight and snapshot transaction use the same socket.
 * A timeout destroys that leased socket, aborting its transaction and releasing locks. */
export async function runWithDb<T>(operation: (database: Database) => Promise<T>): Promise<T> {
  if (!pool) throw new Error('DATABASE_URL is not configured');
  let lastError: unknown;
  const deadline = Date.now() + 9_000;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let client: PoolClient | null = null;
    let released = false;
    try {
      const remaining = () => Math.max(1, deadline - Date.now());
      client = await withTimeout(pool.connect(), Math.min(3_500, remaining()), 'Database pool checkout');
      const db = createDb(client);
      await withTimeout(client.query('SELECT 1').then(() => undefined), Math.min(2_500, remaining()), 'Database preflight');
      return await withTimeout(operation(db), Math.min(6_500, remaining()), 'Database operation');
    } catch (error) {
      lastError = error;
      const retry = isRetryable(error) && attempt === 0 && Date.now() < deadline;
      if (client && !released) {
        // Destroy on timeout/transport error; otherwise return a healthy client to the pool.
        const destroy = error instanceof DatabaseTimeoutError || isRetryable(error);
        client.release(destroy ? new Error('Discarding failed/timed-out PostgreSQL client') : undefined);
        released = true;
      }
      if (!retry) break;
      await pause(200);
      continue;
    } finally {
      if (client && !released) client.release();
    }
  }
  if (lastError instanceof Error) throw lastError;
  throw new Error('Database operation failed');
}
