// ── syncManager.js ────────────────────────────────────────────────────────────
// Pending queue'dagi amallarni Supabase'ga yuborish va internet holatini kuzatish.
// Internet qayta ulanganda avtomatik ishga tushadi.

import { supabase, fromRelay } from './supabase.js';
import {
  getPendingQueue,
  removePendingItem,
  updatePendingItem,
  clearPendingQueue,
  isTempId,
  decodePassword,
} from './offlineStore.js';

// ── Sync callback registratsiyasi ─────────────────────────────────────────────
// Sync tugaganda UI'ni yangilash uchun callback'lar ro'yxati
const syncCallbacks = new Set();

export function onSyncComplete(cb) {
  syncCallbacks.add(cb);
  return () => syncCallbacks.delete(cb); // unsubscribe
}

function notifySyncComplete(result) {
  syncCallbacks.forEach((cb) => {
    try { cb(result); } catch {}
  });
}

// ── Pending queue'ni yuborish ─────────────────────────────────────────────────

/** Noyob belgi (UUID) — yangi rele uchun. */
export function newClientId() {
  try { if (crypto?.randomUUID) return crypto.randomUUID(); } catch {}
  const b = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/**
 * Releni bir marta yozadi: client_id bo'yicha takror bo'lsa, yangisini yaratmaydi,
 * bazadagisini qaytaradi. Javob kelmasa ham — bazada borligini tekshiradi.
 * Qaytaradi: bazadagi qator yoki null (aniqlab bo'lmadi).
 */
export async function insertRelayOnce(row) {
  const findExisting = async () => {
    const { data } = await withTimeout(supabase.from('relays').select('*').eq('client_id', row.client_id).maybeSingle(), 15000);
    return data || null;
  };
  try {
    const { data, error } = await withTimeout(
      supabase.from('relays').upsert(row, { onConflict: 'client_id', ignoreDuplicates: true }).select(), 20000);
    if (!error && data?.length) return data[0];
    if (!error) return await findExisting(); // allaqachon bor edi
    console.warn('[sync] relay insert error:', error);
  } catch (e) {
    console.warn('[sync] relay insert no response:', e?.message);
  }
  try { return await findExisting(); } catch { return null; }
}

/** Matndan doimiy UUID (bir xil matn → bir xil belgi). Import qatorlari uchun. */
export function stableClientId(text) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  const str = String(text);
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  const hex = [h1 ^ h2 ^ h3 ^ h4, h2 ^ h1, h3 ^ h1, h4 ^ h1].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Ko'p releni bo'laklab yozadi; takror belgilar e'tiborsiz qoldiriladi.
 * Qaytaradi: { rows: bazadagi qatorlar (avval yozilganlari ham), missing: yozilmagan soni }.
 */
export async function insertRelaysOnce(rowsIn, chunk = 200) {
  const ids = rowsIn.map((r) => r.client_id);
  for (let i = 0; i < rowsIn.length; i += chunk) {
    const part = rowsIn.slice(i, i + chunk);
    try {
      const { error } = await withTimeout(
        supabase.from('relays').upsert(part, { onConflict: 'client_id', ignoreDuplicates: true }), 30000);
      if (error) console.warn('[import] chunk error:', error);
    } catch (e) { console.warn('[import] chunk no response:', e?.message); }
  }
  // Bazada nima borligini belgilar bo'yicha aniqlaymiz (javob yo'qolgan bo'lsa ham)
  const found = [];
  for (let i = 0; i < ids.length; i += 150) {
    try {
      const { data } = await withTimeout(supabase.from('relays').select('*').in('client_id', ids.slice(i, i + 150)), 20000);
      if (data) found.push(...data);
    } catch { /* tekshirib bo'lmadi */ }
  }
  return { rows: found, missing: ids.length - found.length };
}

let _syncRunning = null;
/** Navbatni yuborish — bir vaqtda faqat bittasi ishlaydi. */
export function syncPendingQueue() {
  if (_syncRunning) return _syncRunning;
  _syncRunning = runSyncPendingQueue().finally(() => { _syncRunning = null; });
  return _syncRunning;
}

async function runSyncPendingQueue() {
  const queue = getPendingQueue();
  if (queue.length === 0) return { synced: 0, failed: 0 };

  let synced = 0;
  let failed = 0;
  // temp_id → real_id xaritasi: bir seansdagi insert'lardan hosil bo'lgan
  const tempIdMap = {};

  for (const item of queue) {
    try {
      let success = false;

      if (item.table === 'relays') {
        success = await syncRelayOp(item, tempIdMap);
      } else if (item.table === 'stations') {
        success = await syncStationOp(item, tempIdMap);
      } else if (item.table === 'uchastkalar') {
        success = await syncUchastkaOp(item, tempIdMap);
      } else if (item.table === 'mexaniklar') {
        success = await syncMexanikOp(item, tempIdMap);
      } else {
        // Noma'lum jadval — o'tkazib yuboramiz
        removePendingItem(item.id);
        continue;
      }

      if (success) {
        removePendingItem(item.id);
        synced++;
      } else {
        failed++;
      }
    } catch (err) {
      console.warn('[syncManager] item failed:', item, err);
      failed++;
    }
  }

  notifySyncComplete({ synced, failed, tempIdMap });
  return { synced, failed, tempIdMap };
}

// ── Relay operatsiyalari ──────────────────────────────────────────────────────

async function syncRelayOp(item, tempIdMap) {
  const { op, data } = item;

  if (op === 'insert') {
    // Temp ID bilan saqlangan — haqiqiy ID kerak
    const payload = { ...data };
    delete payload.id; // Supabase o'zi beradi
    // Eski navbatdagi yozuvlarda belgi bo'lmasligi mumkin — beramiz va navbatda saqlaymiz
    if (!payload.clientId) { payload.clientId = newClientId(); data.clientId = payload.clientId; updatePendingItem(item.id, data); }

    const inserted = await insertRelayOnce({ ...fromRelay(payload), client_id: payload.clientId });
    if (!inserted) return false;
    // Temp ID → Real ID xaritasiga qo'shamiz
    if (data.id) tempIdMap[data.id] = inserted.id;
    return true;
  }

  if (op === 'update') {
    // Agar ID hali temp bo'lsa (keyinroq insert kelishi kutilgan), skip
    const realId = isTempId(data.id) ? tempIdMap[data.id] : data.id;
    if (!realId) return false;

    const { error } = await supabase.rpc('update_relay_anon', {
      p_id: realId,
      p_station_id: data.stationId,
      p_name: data.name,
      p_num: data.num,
      p_stativ: data.stativ || null,
      p_last_check: data.lastCheck || null,
      p_next_check: data.nextCheck || null,
      p_note: data.note || null,
      p_object: data.object || null,
      p_manzil: data.manzil || null,
      // eski navbat yozuvlarida joylashuv bo'lmasa — o'zgartirilmaydi (null)
      p_joylashuv: data.joylashuv === undefined ? null : (data.joylashuv || ''),
    });
    if (error) { console.warn('[sync] relay update error:', error); return false; }
    return true;
  }

  if (op === 'delete') {
    const realId = isTempId(data.id) ? tempIdMap[data.id] : data.id;
    if (!realId) return true; // Temp edi, hech qachon Supabase'ga kiritilmagan
    const { error } = await supabase.from('relays').delete().eq('id', realId);
    if (error) { console.warn('[sync] relay delete error:', error); return false; }
    return true;
  }

  if (op === 'bulk-update') {
    const realId = isTempId(data.id) ? tempIdMap[data.id] : data.id;
    if (!realId) return false;
    const { error } = await supabase.from('relays').update(data.updates).eq('id', realId);
    if (error) { console.warn('[sync] relay bulk-update error:', error); return false; }
    return true;
  }

  return false;
}

// ── Station operatsiyalari ────────────────────────────────────────────────────

async function syncStationOp(item, _tempIdMap) {
  const { op, data } = item;

  if (op === 'insert') {
    const { error: insErr } = await supabase.from('stations').insert({
      id: data.id, name: data.name, username: data.username, uchastka_id: data.uchastka_id || null,
    });
    if (insErr) { console.warn('[sync] station insert error:', insErr); return false; }
    if (data._password) {
      const pw = decodePassword(data._password) || data._password;
      await supabase.rpc('set_station_password', { p_id: data.id, p_password: pw });
    }
    return true;
  }

  if (op === 'update') {
    const { error } = await supabase.from('stations')
      .update({ name: data.name, username: data.username, uchastka_id: data.uchastka_id || null })
      .eq('id', data.id);
    if (error) { console.warn('[sync] station update error:', error); return false; }
    if (data._password) {
      const pw = decodePassword(data._password) || data._password;
      await supabase.rpc('set_station_password', { p_id: data.id, p_password: pw });
    }
    return true;
  }

  if (op === 'delete') {
    await supabase.from('relays').delete().eq('station_id', data.id);
    await supabase.from('stations').delete().eq('id', data.id);
    return true;
  }

  return false;
}

// ── Uchastka operatsiyalari ───────────────────────────────────────────────────

async function syncUchastkaOp(item, _tempIdMap) {
  const { op, data } = item;

  if (op === 'insert') {
    const { error } = await supabase.from('uchastkalar').insert({ id: data.id, name: data.name });
    if (error) { console.warn('[sync] uchastka insert error:', error); return false; }
    return true;
  }

  if (op === 'update') {
    const { error } = await supabase.from('uchastkalar').update({ name: data.name }).eq('id', data.id);
    if (error) { console.warn('[sync] uchastka update error:', error); return false; }
    return true;
  }

  if (op === 'delete') {
    await supabase.from('stations').update({ uchastka_id: null }).eq('uchastka_id', data.id);
    await supabase.from('uchastkalar').delete().eq('id', data.id);
    return true;
  }

  return false;
}

// ── Mexanik operatsiyalari ────────────────────────────────────────────────────

async function syncMexanikOp(item, _tempIdMap) {
  const { op, data } = item;

  if (op === 'insert') {
    const { error } = await supabase.from('mexaniklar').insert({
      id: data.id, name: data.name, username: data.username || null, lavozim: data.lavozim || null, on_leave: !!data.on_leave, sex: data.sex || null,
    });
    if (error) { console.warn('[sync] mexanik insert error:', error); return false; }
    if (data._password) {
      const pw = decodePassword(data._password) || data._password;
      await supabase.rpc('set_mexanik_password', { p_id: data.id, p_password: pw });
    }
    return true;
  }

  if (op === 'update') {
    const { error } = await supabase.from('mexaniklar')
      .update({ name: data.name, username: data.username || null, lavozim: data.lavozim || null, on_leave: !!data.on_leave, sex: data.sex || null })
      .eq('id', data.id);
    if (error) { console.warn('[sync] mexanik update error:', error); return false; }
    if (data._password) {
      const pw = decodePassword(data._password) || data._password;
      await supabase.rpc('set_mexanik_password', { p_id: data.id, p_password: pw });
    }
    return true;
  }

  if (op === 'delete') {
    await supabase.from('mexaniklar').delete().eq('id', data.id);
    return true;
  }

  return false;
}

// ── Internet holati kuzatish (ping-based) ────────────────────────────────────

const PING_URL = `${import.meta.env.VITE_SUPABASE_URL}/rest/v1/?apikey=${import.meta.env.VITE_SUPABASE_ANON_KEY}`;

async function pingServer() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(PING_URL, { method: 'HEAD', signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

let _reallyOnline = true; // so'nggi ping natijasi

export function isOnline() {
  return _reallyOnline;
}

// Tashqaridan darhol sync qilish uchun
export async function triggerSync() {
  const online = await pingServer();
  _reallyOnline = online;
  if (online && getPendingQueue().length > 0) {
    console.log('[syncManager] Manual sync triggered...');
    await syncPendingQueue();
  }
}

let autoSyncEnabled = false;
let autoSyncInterval = null;
let _onlineHandler = null;
let _offlineHandler = null;

export function startAutoSync() {
  if (autoSyncEnabled) return;
  autoSyncEnabled = true;

  async function tick() {
    const online = await pingServer();
    const wasOnline = _reallyOnline;
    _reallyOnline = online;

    // Offline → Online o'tish: queue yuborish
    if (online && !wasOnline) {
      console.log('[syncManager] Connectivity restored — syncing...');
      await syncPendingQueue();
    }

    // Sahifa yangi yuklanganda ham sinab ko'ramiz
    if (online && getPendingQueue().length > 0 && wasOnline) {
      await syncPendingQueue();
    }
  }

  // Browser online/offline eventlarini tinglash — darhol react qilish uchun
  _offlineHandler = () => {
    _reallyOnline = false;
    console.log('[syncManager] Browser reports offline');
  };
  _onlineHandler = async () => {
    console.log('[syncManager] Browser reports online — syncing...');
    // Darhol ping qilib, queue'ni yuboramiz
    const online = await pingServer();
    _reallyOnline = online;
    if (online && getPendingQueue().length > 0) {
      await syncPendingQueue();
    }
  };
  window.addEventListener('online', _onlineHandler);
  window.addEventListener('offline', _offlineHandler);

  // Darhol birinchi tekshiruv
  tick();

  // Har 30 soniyada (batareya tejash uchun 5s dan oshirildi)
  autoSyncInterval = setInterval(tick, 30000);
}

export function stopAutoSync() {
  if (!autoSyncEnabled) return;
  if (autoSyncInterval) { clearInterval(autoSyncInterval); autoSyncInterval = null; }
  if (_onlineHandler) { window.removeEventListener('online', _onlineHandler); _onlineHandler = null; }
  if (_offlineHandler) { window.removeEventListener('offline', _offlineHandler); _offlineHandler = null; }
  autoSyncEnabled = false;
}

