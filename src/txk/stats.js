// ── Statistika hisob-kitoblari (admin va rahbariyat uchun) ─────────────────────
// Manba: txk_stats_data RPC. Bajarilish — plan-grafikdagi bilan bir xil (summarizePlan).
import { supabase } from '../supabase.js';
import { errorCode, summarizePlan, isPlombir } from './api.js';

export const SEXES = ['kip-smb', 'grzamena'];

export async function fetchStats(token, year, month) {
  const { data, error } = await supabase.rpc('txk_stats_data', { p_token: token || null, p_year: year ?? null, p_month: month ?? null });
  if (error) throw Object.assign(new Error(error.message), { code: error.code, txk: errorCode(error) });
  return data;
}

/** Toshkent vaqti bo'yicha sana (YYYY-MM-DD). */
export function localDate(ts) {
  if (!ts) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 5 * 3600 * 1000).toISOString().slice(0, 10);
}

const pad = (n) => String(n).padStart(2, '0');
export const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
export const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
/** Ish kuni: dushanba–juma. */
export const isWorkday = (y, m, d) => { const w = new Date(y, m - 1, d).getDay(); return w !== 0 && w !== 6; };
export const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);

/**
 * Bitta sex (yoki ikkalasi) bo'yicha oy statistikasi.
 * sex: 'kip-smb' | 'grzamena' | 'all'
 */
export function buildStats(data, sex, mexaniklar) {
  if (!data) return null;
  const { year, month, today } = data;
  const plans = (data.plans || []).filter((p) => sex === 'all' || p.sex === sex);
  const planIds = new Set(plans.map((p) => p.id));
  const inPlans = (x) => planIds.has(x.plan_id);
  const items = (data.items || []).filter(inPlans);
  const quotas = (data.quotas || []).filter(inPlans);
  const jobs = (data.jobs || []).filter(inPlans);
  const mexById = new Map(mexaniklar.map((m) => [m.id, m]));
  const roleOf = (id) => mexById.get(id)?.lavozim || null;
  const workersOfSex = mexaniklar.filter((m) => sex === 'all' || (m.sex || 'kip-smb') === sex);

  // Har bir reja alohida hisoblanib qo'shiladi (turlar ikki sexda takrorlanmasin)
  const perPlan = plans.map((p) => ({ plan: p, s: summarizePlan(items.filter((i) => i.plan_id === p.id), quotas.filter((q) => q.plan_id === p.id), jobs.filter((j) => j.plan_id === p.id), today, roleOf) }));
  const required = perPlan.reduce((s, x) => s + x.s.required, 0);
  const done = perPlan.reduce((s, x) => s + x.s.done, 0);
  const percent = required ? Math.min(100, Math.round((done / required) * 100)) : 0;

  // ── Kunlik: yopilgan (bajarilgan) va ta'mirlangan ──
  const nDays = daysInMonth(year, month);
  const closedByDay = Array(nDays + 1).fill(0);
  const repairedByDay = Array(nDays + 1).fill(0);
  const monthPrefix = `${year}-${pad(month)}-`;
  for (const j of jobs) {
    const c = j.status === 'closed' && j.result !== 'faulty' ? localDate(j.closed_at) : null;
    if (c?.startsWith(monthPrefix)) closedByDay[Number(c.slice(8))]++;
    const r = localDate(j.repaired_at);
    if (r?.startsWith(monthPrefix)) repairedByDay[Number(r.slice(8))]++;
  }

  // ── Reja grafigi: ish kunlari bo'yicha teng taqsimlangan "kerak edi" chizig'i ──
  const workdays = []; for (let d = 1; d <= nDays; d++) if (isWorkday(year, month, d)) workdays.push(d);
  const todayDay = today?.startsWith(monthPrefix) ? Number(today.slice(8)) : (today > `${monthPrefix}31` ? nDays : 0);
  const series = [];
  let cum = 0; let wdPassed = 0;
  for (let d = 1; d <= nDays; d++) {
    if (isWorkday(year, month, d)) wdPassed++;
    cum += closedByDay[d];
    series.push({ day: d, ideal: workdays.length ? (required * wdPassed) / workdays.length : 0, actual: d <= todayDay ? cum : null });
  }
  const wdToday = workdays.filter((d) => d <= todayDay).length;
  const shouldPercent = workdays.length ? Math.round((wdToday / workdays.length) * 100) : 0;
  const pace = wdToday ? done / wdToday : 0;
  const forecastPercent = required ? Math.min(100, Math.round(((pace * workdays.length) / required) * 100)) : 0;

  // ── Ishchilar reytingi ──
  const wmap = new Map(perPlan.flatMap((x) => x.s.workers).map((w) => [w.id, { assigned: 0, done: 0, pending: 0 }]));
  for (const x of perPlan) for (const w of x.s.workers) { const a = wmap.get(w.id); a.assigned += w.assigned; a.done += w.done; a.pending += w.pending; }
  const workers = workersOfSex.map((m) => {
    const a = wmap.get(m.id) || { assigned: 0, done: 0, pending: 0 };
    const doneCapped = Math.min(a.done, a.assigned || a.done);
    return { id: m.id, name: m.name, role: m.lavozim, onLeave: !!m.on_leave, sex: m.sex || 'kip-smb', assigned: a.assigned, done: a.done, pending: a.pending,
      percent: a.assigned ? Math.min(100, Math.round((doneCapped / a.assigned) * 100)) : null };
  }).filter((w) => w.assigned > 0 || w.done > 0 || !w.onLeave)
    .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1) || b.done - a.done || a.name.localeCompare(b.name));

  // ── Kun bo'yicha ishchilar faoliyati ──
  const dayActivity = (dayISO) => {
    const byW = new Map();
    const add = (id, k) => { if (!id) return; const x = byW.get(id) || { repaired: 0, closed: 0 }; x[k]++; byW.set(id, x); };
    const types = {};
    for (const j of jobs) {
      if (localDate(j.repaired_at) === dayISO) add(j.repairer_id, 'repaired');
      if (j.status === 'closed' && localDate(j.closed_at) === dayISO) {
        add(j.plombir_id, 'closed');
        types[j.relay_type] = (types[j.relay_type] || 0) + 1;
      }
    }
    const active = workers.filter((w) => !w.onLeave && w.assigned > 0);
    return {
      repaired: [...byW.values()].reduce((s, x) => s + x.repaired, 0),
      closed: [...byW.values()].reduce((s, x) => s + x.closed, 0),
      rows: [...byW.entries()].map(([id, x]) => ({ id, name: mexById.get(id)?.name || id, role: roleOf(id), ...x })).sort((a, b) => (b.closed + b.repaired) - (a.closed + a.repaired)),
      idle: active.filter((w) => !byW.has(w.id)),
      types: Object.entries(types).sort((a, b) => b[1] - a[1]),
    };
  };

  // ── Plombirda kutayotganlar ──
  const waiting = (data.waiting || []).filter((w) => sex === 'all' || w.sex === sex).map((w) => ({
    ...w, days: today ? Math.max(0, daysBetween(localDate(w.repaired_at) || today, today)) : 0,
    repairer: mexById.get(w.repairer_id)?.name || w.repairer_id || '—',
    plombir: mexById.get(w.plombir_id)?.name || w.plombir_id || '—',
  })).sort((a, b) => b.days - a.days);

  // ── Keyingi 3 oy ──
  const fc = (data.forecast || []).filter((f) => sex === 'all' ? f.sex !== 'none' : f.sex === sex);
  const forecastMonths = [...new Set((data.forecast || []).map((f) => f.month))].sort().map((mon) => {
    const rows = fc.filter((f) => f.month === mon);
    const byType = {};
    rows.forEach((f) => { byType[f.type] = (byType[f.type] || 0) + f.count; });
    return {
      month: mon,
      total: rows.reduce((s, f) => s + f.count, 0),
      bySex: Object.fromEntries(SEXES.map((s) => [s, (data.forecast || []).filter((f) => f.month === mon && f.sex === s).reduce((a, f) => a + f.count, 0)])),
      noCard: (data.forecast || []).filter((f) => f.month === mon && f.sex === 'none').reduce((a, f) => a + f.count, 0),
      types: Object.entries(byType).sort((a, b) => b[1] - a[1]),
    };
  });

  // ── Muddati o'tganlar (bugun) ──
  const od = (data.overdue || []).filter((o) => sex === 'all' || o.sex === sex);
  const byStation = new Map();
  for (const o of od) {
    const x = byStation.get(o.station_id) || { station_id: o.station_id, station: o.station || o.station_id, count: 0, oldest: o.oldest, bySex: {} };
    x.count += o.count; x.bySex[o.sex] = (x.bySex[o.sex] || 0) + o.count;
    if (o.oldest < x.oldest) x.oldest = o.oldest;
    byStation.set(o.station_id, x);
  }
  const overdue = [...byStation.values()].map((x) => ({ ...x, days: today ? daysBetween(x.oldest, today) : 0 })).sort((a, b) => b.count - a.count);

  return {
    year, month, today, todayDay, nDays, plans, required, done, percent,
    closedByDay, repairedByDay, series, shouldPercent, forecastPercent, wdToday, workdaysTotal: workdays.length,
    workers, dayActivity, waiting, forecastMonths, overdue, overdueTotal: overdue.reduce((s, x) => s + x.count, 0),
    pending: perPlan.reduce((s, x) => s + x.s.pending, 0),
    isPlombir: (id) => isPlombir(roleOf(id)),
  };
}
