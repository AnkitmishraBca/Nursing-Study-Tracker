import { crud } from '../_crud'; import { voiceNotes } from '@/db/schema';
const h=crud(voiceNotes,{id:'id',title:'title',duration_sec:'durationSec',audio_data:'audioData',created_at:'createdAt'},voiceNotes.createdAt);
export const GET=h.GET; export const POST=h.POST; export const DELETE=h.DELETE;
