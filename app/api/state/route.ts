import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { DatabaseTimeoutError, isDbConfigured, runWithDb } from '@/db/client';
import * as s from '@/db/schema';
import { makeInitialState } from '@/lib/seed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'syd1';
export const maxDuration = 20;

function dbError(error: unknown) {
  const timedOut = error instanceof DatabaseTimeoutError;
  const item = error && typeof error === 'object' ? error as { code?: unknown; cause?: { code?: unknown } } : null;
  const message = error instanceof Error ? error.message : 'Database request failed';
  const codeValue = item?.code ?? item?.cause?.code;
  const code = codeValue ? String(codeValue) : timedOut ? 'DB_TIMEOUT' : 'DB_ERROR';
  return NextResponse.json({ error: message, code }, { status: timedOut ? 504 : 500 });
}

export async function GET() {
  if (!isDbConfigured) return NextResponse.json({ error: 'Cloud sync is disabled: DATABASE_URL is missing or invalid.' }, { status: 503 });
  try {
    const snapshot = await runWithDb(async (db) => {
      const [settings] = await db.select().from(s.userSettings).where(eq(s.userSettings.userId, 'me')).limit(1);
      const [stats] = await db.select().from(s.userStats).where(eq(s.userStats.userId, 'me')).limit(1);
      // Keep these reads sequential: postgres.js can pipeline concurrent queries
      // on a busy connection, which is unsafe with Supavisor transaction pooling.
      const subjects = await db.select().from(s.subjects).where(eq(s.subjects.userId, 'me'));
      const topics = await db.select().from(s.topics).where(eq(s.topics.userId, 'me'));
      const study = await db.select().from(s.studySessions).where(eq(s.studySessions.userId, 'me'));
      const waste = await db.select().from(s.wasteSessions).where(eq(s.wasteSessions.userId, 'me'));
      const marks = await db.select().from(s.calendarMarks).where(eq(s.calendarMarks.userId, 'me'));
      const alarms = await db.select().from(s.alarms).where(eq(s.alarms.userId, 'me'));
      const notes = await db.select().from(s.notes).where(eq(s.notes.userId, 'me'));
      const health = await db.select().from(s.healthLogs).where(eq(s.healthLogs.userId, 'me'));
      const mocks = await db.select().from(s.mockTests).where(eq(s.mockTests.userId, 'me'));
      const initial = makeInitialState();
      return {
        settings: settings ? { examName: settings.examName, examDate: settings.examDate, studyTime: settings.studyTime, alarmEnabled: settings.alarmEnabled, alarmDays: settings.alarmDays, snoozeMinutes: settings.snoozeMinutes, focusMode: settings.focusMode, pomodoroMin: settings.pomodoroMin, shortBreakMin: settings.shortBreakMin, longBreakMin: settings.longBreakMin, streakFreezes: settings.streakFreezes, frozenDates: settings.frozenDates } : initial.settings,
        stats: stats ? { xp: stats.xp, streak: stats.streak, longest_streak: stats.longestStreak, total_minutes: stats.totalMinutes, last_study_date: stats.lastStudyDate } : initial.stats,
        subjects: subjects.map(({ userId, ...x }) => x),
        topics: topics.map(({ userId, ...x }) => ({ ...x, subject_id: x.subjectId, subjectId: undefined, revision_count: x.revisionCount, revisionCount: undefined, last_studied_at: x.lastStudiedAt, lastStudiedAt: undefined })),
        study_sessions: study.map(({ userId, ...x }) => ({ ...x, subject_id: x.subjectId, topic_id: x.topicId, ended_at: x.endedAt, subjectId: undefined, topicId: undefined, endedAt: undefined })),
        waste_sessions: waste.map(({ userId, ...x }) => ({ ...x, ended_at: x.endedAt, endedAt: undefined })),
        calendar_marks: marks.map(({ userId, ...x }) => x),
        alarms: alarms.map(({ userId, ...x }) => ({ ...x, scheduled_at: x.scheduledAt, fired_at: x.firedAt, snoozed_to: x.snoozedTo, scheduledAt: undefined, firedAt: undefined, snoozedTo: undefined })),
        notes: notes.map(({ userId, ...x }) => ({ ...x, created_at: x.createdAt, updated_at: x.updatedAt, createdAt: undefined, updatedAt: undefined })),
        health_logs: health.map(({ userId, ...x }) => ({ ...x, sleep_hours: x.sleepHours, updated_at: x.updatedAt, sleepHours: undefined, updatedAt: undefined })),
        mock_tests: mocks.map(({ userId, ...x }) => ({ ...x, taken_at: x.takenAt, takenAt: undefined })),
      };
    });
    return NextResponse.json(snapshot);
  } catch (error) { return dbError(error); }
}

export async function POST(request: Request) {
  if (!isDbConfigured) return NextResponse.json({ error: 'Cloud sync is disabled: DATABASE_URL is missing or invalid.' }, { status: 503 });
  let data: any;
  try { data = await request.json(); }
  catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  if (!data?.settings || !Array.isArray(data.subjects) || !Array.isArray(data.topics)) return NextResponse.json({ error: 'Invalid state snapshot' }, { status: 400 });
  try {
    await runWithDb((db) => db.transaction(async (tx) => {
      await tx.delete(s.topics).where(eq(s.topics.userId, 'me'));
      await tx.delete(s.studySessions).where(eq(s.studySessions.userId, 'me'));
      await tx.delete(s.wasteSessions).where(eq(s.wasteSessions.userId, 'me'));
      await tx.delete(s.calendarMarks).where(eq(s.calendarMarks.userId, 'me'));
      await tx.delete(s.alarms).where(eq(s.alarms.userId, 'me'));
      await tx.delete(s.notes).where(eq(s.notes.userId, 'me'));
      await tx.delete(s.healthLogs).where(eq(s.healthLogs.userId, 'me'));
      await tx.delete(s.mockTests).where(eq(s.mockTests.userId, 'me'));
      await tx.delete(s.subjects).where(eq(s.subjects.userId, 'me'));
      const subjectRows = data.subjects.map((x: any) => ({ userId: 'me', ...x }));
      if (subjectRows.length) await tx.insert(s.subjects).values(subjectRows);
      const topicRows = data.topics.map((x: any) => ({ userId: 'me', id: x.id, subjectId: x.subject_id ?? x.subjectId, title: x.title, level1: x.level1, level2: x.level2, level3: x.level3, revisionCount: x.revision_count ?? x.revisionCount ?? 0, lastStudiedAt: x.last_studied_at ?? x.lastStudiedAt ?? null }));
      if (topicRows.length) await tx.insert(s.topics).values(topicRows);
      const settings = data.settings;
      await tx.insert(s.userSettings).values({ userId: 'me', examName: settings.examName, examDate: settings.examDate || null, studyTime: settings.studyTime, alarmEnabled: settings.alarmEnabled, alarmDays: settings.alarmDays, snoozeMinutes: settings.snoozeMinutes, focusMode: settings.focusMode, pomodoroMin: settings.pomodoroMin, shortBreakMin: settings.shortBreakMin, longBreakMin: settings.longBreakMin, streakFreezes: settings.streakFreezes, frozenDates: settings.frozenDates }).onConflictDoUpdate({ target: s.userSettings.userId, set: { examName: settings.examName, examDate: settings.examDate || null, studyTime: settings.studyTime, alarmEnabled: settings.alarmEnabled, alarmDays: settings.alarmDays, snoozeMinutes: settings.snoozeMinutes, focusMode: settings.focusMode, pomodoroMin: settings.pomodoroMin, shortBreakMin: settings.shortBreakMin, longBreakMin: settings.longBreakMin, streakFreezes: settings.streakFreezes, frozenDates: settings.frozenDates } });
      const stats = data.stats ?? {};
      await tx.insert(s.userStats).values({ userId: 'me', xp: stats.xp ?? 0, streak: stats.streak ?? 0, longestStreak: stats.longest_streak ?? 0, totalMinutes: stats.total_minutes ?? 0, lastStudyDate: stats.last_study_date ?? null }).onConflictDoUpdate({ target: s.userStats.userId, set: { xp: stats.xp ?? 0, streak: stats.streak ?? 0, longestStreak: stats.longest_streak ?? 0, totalMinutes: stats.total_minutes ?? 0, lastStudyDate: stats.last_study_date ?? null } });
      const insertRows = async (table: any, rows: any[]) => { if (rows.length) await tx.insert(table).values(rows.map((x) => ({ ...x, userId: 'me' }))); };
      await insertRows(s.studySessions, (data.study_sessions ?? []).map((x: any) => ({ id:x.id, subjectId:x.subject_id ?? null, topicId:x.topic_id ?? null, minutes:x.minutes, mode:x.mode, endedAt:x.ended_at })));
      await insertRows(s.wasteSessions, (data.waste_sessions ?? []).map((x: any) => ({ id:x.id, category:x.category, minutes:x.minutes, endedAt:x.ended_at })));
      await insertRows(s.calendarMarks, (data.calendar_marks ?? []).map((x: any) => ({ date:x.date, status:x.status, note:x.note ?? null })));
      await insertRows(s.alarms, (data.alarms ?? []).map((x: any) => ({ id:x.id, scheduledAt:x.scheduled_at, firedAt:x.fired_at ?? null, snoozedTo:x.snoozed_to ?? null, status:x.status, note:x.note ?? null })));
      await insertRows(s.notes, (data.notes ?? []).map((x: any) => ({ id:x.id, title:x.title, body:x.body, createdAt:x.created_at, updatedAt:x.updated_at })));
      await insertRows(s.healthLogs, (data.health_logs ?? []).map((x: any) => ({ id:x.id, date:x.date, water:x.water, diet:x.diet ?? null, sleepHours:x.sleep_hours, mood:x.mood ?? null, updatedAt:x.updated_at })));
      await insertRows(s.mockTests, (data.mock_tests ?? []).map((x: any) => ({ id:x.id, title:x.title, score:x.score ?? null, total:x.total, takenAt:x.taken_at })));
    }));
    return NextResponse.json({ ok: true });
  } catch (error) { return dbError(error); }
}
