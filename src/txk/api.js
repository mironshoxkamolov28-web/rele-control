// ── TXK: oylik reja (rele turi va soni bo'yicha), ishchi tekshiruvlari ────────
// Admin — Supabase Auth sessiyasi bilan jadvallarni o'qiydi va RPC chaqiradi.
// Ishchi / kuzatuvchi — login paytida olingan token bilan faqat RPC chaqiradi.
import { supabase } from '../supabase.js';
import { normalizeRelayName } from '../relayHelpers.js';

export const RESULTS = ['ok', 'faulty', 'adjusted'];

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function monthKey(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Xatoni tushunarli kodga aylantiradi. Tarmoq xatosi bo'lsa 'NETWORK'. */
export function errorCode(error) {
  if (!error) return null;
  const msg = String(error.message || error);
  const known = ['SESSION_EXPIRED', 'ADMIN_REQUIRED', 'PLAN_NOT_DRAFT', 'PLAN_NOT_APPROVED', 'BAD_TRANSITION', 'REASON_REQUIRED',
    'PLAN_CLOSED', 'PLAN_HAS_ASSIGNED_TASKS', 'PASSWORD_TOO_SHORT', 'PASSWORD_REQUIRED'];
  const hit = known.find((k) => msg.includes(k));
  if (hit) return hit;
  if (!error.code && /fetch|network|Failed|timeout/i.test(msg)) return 'NETWORK';
  if (error.code === '23505') return 'DUPLICATE';
  return msg;
}

export function isMissingTable(e) {
  return !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202'
    || (/txk_/.test(e.message || '') && /not find|does not exist/i.test(e.message || '')));
}

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code, txk: errorCode(error) });
  return data;
}

async function selectAll(table, filter) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filter(supabase.from(table).select('*')).order('id').range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

// ── Reja hisob-kitobi (admin va kuzatuvchi uchun umumiy) ──────────────────────
export const itemRequired = (it) => Math.max(0, (it.due_count || 0) + (it.adjust || 0));
export const ROLES = ['elektromontyor', 'elektromexanik', 'pravaplombir'];
/** Lavozimi kiritilmagan ishchi pravaplombir kabi ishlaydi (o'zi tekshirib o'zi yopadi). */
export const isPlombir = (lavozim) => (lavozim || 'pravaplombir') === 'pravaplombir';

/**
 * Rele turi kaliti (bazadagi txk_norm_type bilan bir xil): normalizeRelayName +
 * nomda tire bo'lmasa bosh harflardan keyin tire ("ТШ65" → "ТШ-65", "КШ1-280" o'zgarmaydi).
 */
export function txkType(name) {
  const n = normalizeRelayName(name);
  if (!n) return '—';
  return n.includes('-') ? n : n.replace(/^([^\d]+)(\d)/, '$1-$2');
}

// ── Davriylik guruhlari (qog'ozdagi ГОД / 3х / 5-ти / 10\15) ──────────────────
export const PERIOD_GROUPS = ['god', '3x', '5', '10_15', 'other'];
export const PERIOD_LABELS = { god: 'ГОД', '3x': '3х', 5: '5-ти', '10_15': '10\\15', other: 'Прочие' };

/** Rele davriyligi: oxirgi va keyingi tekshirish sanasi orasidagi yillar bo'yicha. */
export function periodGroup(relay) {
  const a = Date.parse(relay.lastCheck || relay.last_check || '');
  const b = Date.parse(relay.nextCheck || relay.next_check || '');
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return 'other';
  const years = (b - a) / (365.25 * 864e5);
  if (years < 2) return 'god';
  if (years < 4) return '3x';
  if (years < 7.5) return '5';
  return '10_15';
}

/**
 * Har bir rele turi qaysi davriylik guruhiga kirishi — shu oy oxirigacha muddati
 * keladigan relelar orasida eng ko'p uchraydigan davriylik.
 * normalize — ilovadagi normalizeRelayName (bazadagi txk_norm_type bilan bir xil).
 */
export function typePeriodGroups(relays, monthEndISO, normalize, isExcludedStation) {
  const counts = {};
  relays.forEach((r) => {
    if (!r.nextCheck || r.nextCheck >= monthEndISO || isExcludedStation(r.stationId)) return;
    const type = normalize(r.name) || '—';
    const g = periodGroup(r);
    (counts[type] = counts[type] || {})[g] = (counts[type][g] || 0) + 1;
  });
  return Object.fromEntries(Object.entries(counts).map(([type, c]) => [type, Object.entries(c).sort((x, y) => y[1] - x[1])[0][0]]));
}

/**
 * items, quotas, jobs → turlar va ishchilar kesimida xulosa.
 * Har bir rele ikki bosqichdan o'tadi: ta'mir (montyor/mexanik) va tekshirib yopish (pravaplombir),
 * shuning uchun tur bo'yicha ikki xil "berilgan" son bor: assignedRepair va assignedPlombir.
 * Tur bo'yicha:  done — yopilgan va yaroqli; faulty — yopilgan, nosoz; pending — pravaplombirda kutmoqda.
 * Ishchi bo'yicha (kvota hisobiga):
 *   ta'mirlovchi — ta'mirlab topshirganlari (done), shundan hali yopilmagani (pending);
 *   pravaplombir — yopganlari (done; o'z relelari ham, qabul qilganlari ham), unga topshirilib
 *                  hali yopilmaganlar (pending), shundan boshqalardan qabul qilganlari (received).
 */
export function summarizePlan(items, quotas, jobs, today = todayISO(), roleOf = () => null) {
  const types = {};
  const ensureType = (t) => (types[t] = types[t] || { type: t, required: 0, overdue: 0, due: 0, adjust: 0, assigned: 0, assignedRepair: 0, assignedPlombir: 0, done: 0, faulty: 0, pending: 0, stations: {} });
  items.forEach((it) => {
    const x = ensureType(it.relay_type);
    x.required = itemRequired(it); x.overdue = it.overdue_count || 0; x.due = it.due_count || 0;
    x.adjust = it.adjust || 0; x.adjustReason = it.adjust_reason; x.stations = it.stations || {};
  });
  const workers = {};
  const ensureWorker = (w) => (workers[w] = workers[w] || { id: w, role: roleOf(w), assigned: 0, done: 0, faulty: 0, pending: 0, received: 0, overdue: 0, byType: {} });
  const ensureWT = (w, type) => (w.byType[type] = w.byType[type] || { quantity: 0, done: 0, pending: 0 });
  quotas.forEach((q) => {
    const x = ensureType(q.relay_type);
    x.assigned += q.quantity;
    if (isPlombir(roleOf(q.mexanik_id))) x.assignedPlombir += q.quantity; else x.assignedRepair += q.quantity;
    const w = ensureWorker(q.mexanik_id);
    w.assigned += q.quantity;
    Object.assign(ensureWT(w, q.relay_type), { quota: q, quantity: q.quantity });
  });
  jobs.forEach((j) => {
    const x = ensureType(j.relay_type);
    const closed = j.status === 'closed';
    if (closed && j.result === 'faulty') x.faulty++;
    else if (closed) x.done++;
    else x.pending++;
    if (j.repairer_id) {
      const w = ensureWorker(j.repairer_id); const wt = ensureWT(w, j.relay_type);
      w.done++; wt.done++;
      if (!closed) { w.pending++; wt.pending++; }
    }
    if (j.plombir_id) {
      const p = ensureWorker(j.plombir_id); const pt = ensureWT(p, j.relay_type);
      if (closed) { p.done++; pt.done++; if (j.repairer_id) p.received++; }
      else { p.pending++; pt.pending++; }
    }
  });
  // Muddati o'tgan: muddat o'tgan, lekin hali soni to'lmagan qism
  Object.values(workers).forEach((w) => {
    Object.values(w.byType).forEach((bt) => {
      if (bt.quota?.due_date && bt.quota.due_date < today) w.overdue += Math.max(0, bt.quantity - bt.done);
    });
  });
  const typeList = Object.values(types).sort((a, b) => b.required - a.required || a.type.localeCompare(b.type));
  const sum = (k) => typeList.reduce((s, x) => s + x[k], 0);
  const required = sum('required');
  const done = typeList.reduce((s, x) => s + Math.min(x.done, x.required || x.done), 0);
  return {
    types: typeList,
    workers: Object.values(workers),
    required,
    assigned: sum('assigned'),
    assignedRepair: sum('assignedRepair'),
    assignedPlombir: sum('assignedPlombir'),
    done,
    faulty: sum('faulty'),
    pending: sum('pending'),
    overdue: sum('overdue'),
    percent: required ? Math.min(100, Math.round((done / required) * 100)) : 0,
  };
}

/** Sonni ishchilar o'rtasida teng bo'lish; qoldiq eng kam yuklamali ishchilarga. */
export function splitEvenly(qty, workerIds, currentLoad = {}) {
  if (!workerIds.length || qty <= 0) return {};
  const base = Math.floor(qty / workerIds.length);
  let rest = qty - base * workerIds.length;
  const out = Object.fromEntries(workerIds.map((w) => [w, base]));
  [...workerIds].sort((a, b) => (currentLoad[a] || 0) - (currentLoad[b] || 0)).forEach((w) => { if (rest > 0) { out[w]++; rest--; } });
  return out;
}

// ── Login ─────────────────────────────────────────────────────────────────────
export async function mexanikLogin(id, username, password) {
  const data = await rpc('txk_mexanik_login', { p_id: id, p_username: username, p_password: password });
  return data?.[0] || null; // { token, id, name, error }
}

export async function observerLogin(username, password) {
  const data = await rpc('txk_observer_login', { p_username: username, p_password: password });
  return data?.[0] || null;
}

export async function txkLogout(token) {
  if (!token) return;
  try { await supabase.rpc('txk_logout', { p_token: token }); } catch {}
}

// ── Admin ─────────────────────────────────────────────────────────────────────
export async function fetchPlans() {
  const { data, error } = await supabase.from('txk_plans').select('*').order('year', { ascending: false }).order('month', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchPlanData(planId) {
  const [items, quotas, jobs, stationItems] = await Promise.all([
    selectAll('txk_plan_items', (q) => q.eq('plan_id', planId)),
    selectAll('txk_quotas', (q) => q.eq('plan_id', planId)),
    selectAll('txk_jobs', (q) => q.eq('plan_id', planId)),
    selectAll('txk_plan_station_items', (q) => q.eq('plan_id', planId)).catch(() => []),
  ]);
  return { items, quotas, jobs, stationItems };
}

export const generatePlan = (year, month, includeOverdue = false, sex = 'kip-smb') => rpc('txk_generate_plan', { p_year: year, p_month: month, p_include_overdue: includeOverdue, p_sex: sex });
/** Ta'tilga chiqqan ishchining bajarilmagan qoldig'ini shu sex/lavozimdagilarga o'tkazadi. */
export const transferLeave = (mexanikId) => rpc('txk_transfer_leave', { p_mexanik_id: mexanikId });
/** Qo'lda reja: stansiya × tur × soni (0 → o'chirish). */
export const setStationItem = (planId, stationId, relayType, quantity, grp) =>
  rpc('txk_plan_station_set', { p_plan_id: planId, p_station_id: stationId, p_relay_type: relayType, p_quantity: quantity, p_grp: grp });
export const createManualPlan = (year, month, sex) => rpc('txk_create_manual_plan', { p_year: year, p_month: month, p_sex: sex });
/** Qog'ozdagi "ПЛАН" ustunlari. */
export const STATION_GROUPS = ['god', '3x', '5', '10_15', 'blok'];
export const STATION_GROUP_LABELS = { god: 'ГОД', '3x': '3х', 5: '5-ти', '10_15': '10\\15', blok: 'Блоки' };
export const setPlanStatus = (planId, status) => rpc('txk_set_plan_status', { p_plan_id: planId, p_status: status });
export const adjustItem = (planId, relayType, adjust, reason) => rpc('txk_adjust_item', { p_plan_id: planId, p_relay_type: relayType, p_adjust: adjust, p_reason: reason || null });
export const setQuota = (planId, mexanikId, relayType, quantity, due) => rpc('txk_set_quota', { p_plan_id: planId, p_mexanik_id: mexanikId, p_relay_type: relayType, p_quantity: quantity, p_due: due || null });

export async function fetchObservers() {
  const { data, error } = await supabase.from('txk_observers').select('id,name,username,active,created_at').order('name');
  if (error) throw error;
  return data || [];
}
export const saveObserver = (o) => rpc('txk_admin_save_observer', {
  p_id: o.id || null, p_name: o.name, p_username: o.username, p_password: o.password || null, p_active: o.active ?? true,
});
export const deleteObserver = (id) => rpc('txk_admin_delete_observer', { p_id: id });

// ── Ishchi: kesh + offline navbat ─────────────────────────────────────────────
const cacheKey = (mexId) => `rc_txk_worker2_${mexId}`;
const QUEUE_KEY = 'rc_txk_job_queue';
const EMPTY = { lavozim: null, sex: 'kip-smb', quotas: [], jobs: [], plombirs: [], kip_relays: [], types: [] };

function readJSON(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
function writeJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

export const getWorkerQueue = () => readJSON(QUEUE_KEY, []);
const setWorkerQueue = (q) => writeJSON(QUEUE_KEY, q);
export const pendingCount = (mexId) => getWorkerQueue().filter((q) => q.mexId === mexId).length;

/**
 * Yuborilmagan amallarni kesh ustiga qo'llaydi — offline'da ham to'g'ri ko'rinishi uchun.
 * repair: yangi 'repaired' ish; close (jobId bilan): mavjud ishni yopadi; close (jobId'siz): o'z releni yopadi.
 */
function withQueue(data, auth) {
  const pending = getWorkerQueue().filter((q) => q.mexId === auth.id);
  if (!pending.length) return data;
  const relayById = Object.fromEntries((data.kip_relays || []).map((r) => [r.id, r]));
  const plombirName = (id) => (data.plombirs || []).find((p) => p.id === id)?.name;
  const known = new Set((data.jobs || []).flatMap((j) => [j.client_id, j.close_client_id]).filter(Boolean));
  let jobs = [...(data.jobs || [])];
  pending.filter((q) => !known.has(q.clientId)).forEach((q) => {
    const r = relayById[q.relayId] || {};
    const relayFields = { relay_num: q.num || r.num, relay_name: r.name, relay_stativ: q.stativ ?? r.stativ, relay_type: r.relay_type };
    if (q.kind === 'repair') {
      jobs.unshift({ id: q.clientId, client_id: q.clientId, plan_id: q.planId, relay_id: q.relayId, ...relayFields,
        repairer_id: auth.id, repaired_at: q.at, repair_comment: q.comment, plombir_id: q.plombirId,
        plombir_name: plombirName(q.plombirId), status: 'repaired', _pending: true });
    } else if (q.jobId) {
      jobs = jobs.map((j) => (j.id === q.jobId ? { ...j, status: 'closed', result: q.result, measured: q.measured,
        comment: q.comment, closed_at: q.at, relay_num: q.num || j.relay_num, relay_stativ: q.stativ ?? j.relay_stativ, _pending: true } : j));
    } else {
      jobs.unshift({ id: q.clientId, client_id: q.clientId, plan_id: q.planId, relay_id: q.relayId, ...relayFields,
        plombir_id: auth.id, status: 'closed', result: q.result, measured: q.measured, comment: q.comment,
        closed_at: q.at, _pending: true });
    }
  });
  return { ...data, jobs };
}

export async function loadWorkerData(auth) {
  const data = { ...EMPTY, ...((await rpc('txk_worker_data', { p_token: auth.txkToken })) || {}) };
  writeJSON(cacheKey(auth.id), data);
  return withQueue(data, auth);
}

export const cachedWorkerData = (auth) => withQueue({ ...EMPTY, ...readJSON(cacheKey(auth.id), EMPTY) }, auth);

const newClientId = (auth) => `${auth.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** Montyor / mexanik: ta'mirladi va pravaplombirga topshirdi. */
export function queueRepair(auth, { planId, relayId, plombirId, comment }) {
  setWorkerQueue([...getWorkerQueue(), {
    kind: 'repair', clientId: newClientId(auth), mexId: auth.id, planId, relayId, plombirId, comment, at: new Date().toISOString(),
  }]);
}

/** Pravaplombir: yopish (jobId — topshirilgan rele; yo'q bo'lsa o'z rejasidan planId+relayId). */
export function queueClose(auth, { jobId, planId, relayId, result, measured, comment, num, stativ, joylashuv }) {
  setWorkerQueue([...getWorkerQueue(), {
    kind: 'close', clientId: newClientId(auth), mexId: auth.id, jobId: jobId || null, planId, relayId,
    result, measured, comment, num, stativ, joylashuv: joylashuv || null, at: new Date().toISOString(),
  }]);
}

let flushing = false;
/** Navbatni serverga yuboradi. Tarmoq xatosida to'xtaydi; server rad etganlar `rejected` ga. */
export async function flushWorkerQueue(auth) {
  if (flushing || !auth?.txkToken) return { sent: 0, rejected: [], sessionExpired: false };
  flushing = true;
  let sent = 0; const rejected = []; let sessionExpired = false;
  try {
    for (const item of getWorkerQueue().filter((q) => q.mexId === auth.id)) {
      try {
        const res = item.kind === 'repair'
          ? await rpc('txk_worker_repair', {
            p_token: auth.txkToken, p_client_id: item.clientId, p_plan_id: item.planId, p_relay_id: item.relayId,
            p_plombir_id: item.plombirId, p_comment: item.comment || null, p_at: item.at,
          })
          : await rpc('txk_worker_close', {
            p_token: auth.txkToken, p_client_id: item.clientId, p_job_id: item.jobId || null,
            p_plan_id: item.jobId ? null : item.planId, p_relay_id: item.jobId ? null : item.relayId,
            p_result: item.result, p_measured: item.measured || null, p_comment: item.comment || null,
            p_num: item.num ?? null, p_stativ: item.stativ ?? null, p_at: item.at, p_joylashuv: item.joylashuv || null,
          });
        if (!res?.ok) rejected.push({ ...item, error: res?.error });
        setWorkerQueue(getWorkerQueue().filter((q) => q.clientId !== item.clientId));
        sent++;
      } catch (e) {
        if (e.txk === 'SESSION_EXPIRED') sessionExpired = true;
        break;
      }
    }
  } finally {
    flushing = false;
  }
  return { sent, rejected, sessionExpired };
}

// ── Kuzatuvchi ────────────────────────────────────────────────────────────────
export const fetchObserverData = (token, planId) => rpc('txk_observer_data', { p_token: token, p_plan_id: planId || null });
