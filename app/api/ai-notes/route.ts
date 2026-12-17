import { crud } from '../_crud'; import { aiNotes } from '@/db/schema';
const h=crud(aiNotes,{id:'id',title:'title',source_text:'sourceText',mode:'mode',language:'language',provider:'provider',model:'model',content:'content',created_at:'createdAt'},aiNotes.createdAt);
export const GET=h.GET; export const POST=h.POST; export const DELETE=h.DELETE;
