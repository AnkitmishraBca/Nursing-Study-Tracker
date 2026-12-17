import { NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/db/client';

export function crud(table: any, fields: Record<string,string>, orderColumn: any) {
  return {
    GET: async () => {
      const db = getDb();
      if (!db) return NextResponse.json({ error: 'DATABASE_URL is not configured' }, { status: 503 });
      try {
        const rows = await db.select().from(table).where(eq(table.userId, 'me')).orderBy(desc(orderColumn));
        return NextResponse.json(rows.map((row: any) => {
          const out: Record<string, any> = {};
          for (const [json, prop] of Object.entries(fields)) out[json] = row[prop];
          return out;
        }));
      } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Database error' }, { status: 500 }); }
    },
    POST: async (request: Request) => {
      const db = getDb();
      if (!db) return NextResponse.json({ error: 'DATABASE_URL is not configured' }, { status: 503 });
      try {
        const body = await request.json();
        const row: Record<string, any> = { userId: 'me' };
        for (const [json, prop] of Object.entries(fields)) if (body[json] !== undefined) row[prop] = body[json];
        await db.insert(table).values(row).onConflictDoUpdate({ target: table.id, set: Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'id' && k !== 'userId')) });
        return NextResponse.json({ ok: true });
      } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Database error' }, { status: 500 }); }
    },
    DELETE: async (request: Request) => {
      const db = getDb();
      if (!db) return NextResponse.json({ error: 'DATABASE_URL is not configured' }, { status: 503 });
      const id = new URL(request.url).searchParams.get('id');
      if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });
      try { await db.delete(table).where(eq(table.id, id)); return NextResponse.json({ ok: true }); }
      catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Database error' }, { status: 500 }); }
    },
  };
}
