import { supabase } from '../supabase.js';

/**
 * Mexaniklar ro'yxati. Yangi ustunlar (lavozim, on_leave) bazada hali bo'lmasa
 * (migratsiya qo'llanmagan) — eski ustunlar bilan yuklaymiz, aks holda login
 * sahifasida ro'yxat bo'sh qolib ketadi.
 */
export async function fetchMexaniklar() {
  const withSex = await supabase.from('mexaniklar').select('id,name,username,lavozim,on_leave,sex');
  if (!withSex.error) return withSex;
  const full = await supabase.from('mexaniklar').select('id,name,username,lavozim,on_leave');
  if (!full.error) return full;
  const withRole = await supabase.from('mexaniklar').select('id,name,username,lavozim');
  if (!withRole.error) return withRole;
  return supabase.from('mexaniklar').select('id,name,username');
}
