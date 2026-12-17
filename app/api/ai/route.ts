import { NextResponse } from 'next/server';
import { generateWithFallback, providerStatus, AiError } from '@/lib/ai';
export const runtime = 'nodejs';
export async function GET() { return NextResponse.json({ providers: providerStatus() }); }
export async function POST(request: Request) {
  try { const body = await request.json(); const result = await generateWithFallback(body); return NextResponse.json({ ok: true, ...result }); }
  catch (e) { const status = e instanceof AiError && e.code === 'bad_input' ? 400 : e instanceof AiError && e.code === 'no_provider' ? 503 : 502; return NextResponse.json({ error: e instanceof Error ? e.message : 'AI request failed' }, { status }); }
}
