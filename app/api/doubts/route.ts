import { crud } from '../_crud'; import { aiDoubts } from '@/db/schema';
const h=crud(aiDoubts,{id:'id',question:'question',answer:'answer',provider:'provider',model:'model',language:'language',created_at:'createdAt'},aiDoubts.createdAt);
export const GET=h.GET; export const POST=h.POST; export const DELETE=h.DELETE;
