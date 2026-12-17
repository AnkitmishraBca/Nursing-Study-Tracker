import { crud } from '../_crud'; import { aiPanicSessions } from '@/db/schema';
const h=crud(aiPanicSessions,{id:'id',subject_id:'subjectId',subject_name:'subjectName',content:'content',provider:'provider',model:'model',created_at:'createdAt'},aiPanicSessions.createdAt);
export const GET=h.GET; export const POST=h.POST; export const DELETE=h.DELETE;
