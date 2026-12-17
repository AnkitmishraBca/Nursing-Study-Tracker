import { crud } from '../_crud'; import { quizAttempts } from '@/db/schema';
const h=crud(quizAttempts,{id:'id',subject_name:'subjectName',topic:'topic',total:'total',score:'score',provider:'provider',created_at:'createdAt'},quizAttempts.createdAt);
export const GET=h.GET; export const POST=h.POST; export const DELETE=h.DELETE;
