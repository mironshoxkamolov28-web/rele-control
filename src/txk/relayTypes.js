// ── Rele turlari: nomni to'g'rilash, ma'lumotnoma (kartalar) ─────────────────────
import { supabase } from '../supabase.js';
import { normalizeRelayName } from '../relayHelpers.js';

export const TYPE_ROLES = ['elektromontyor', 'elektromexanik', 'pravaplombir'];
export const TOIFALAR = ['kontaktli', 'kontaktsiz'];
/** Toifa → sex va zaxira stansiyasi. */
export const SEX_OF_TOIFA = { kontaktli: 'kip-smb', kontaktsiz: 'grzamena' };
/** Muddat variantlari: aniq yillar, "joyiga qarab" va "kuyguncha". */
export const PERIOD_OPTIONS = ['1', '3', '5', '10', '15', 'location', 'burnout'];
export const periodOptionOf = (row) => (row?.period_mode === 'location' ? 'location' : row?.period_mode === 'burnout' ? 'burnout' : row?.period_years ? String(Number(row.period_years)) : '');
export function periodLabel(t, row) {
  if (row?.period_mode === 'location') return t('types.periodLocation');
  if (row?.period_mode === 'burnout') return t('types.periodBurnout');
  return row?.period_years ? t('types.periodShort', Number(row.period_years)) : '—';
}
/** Karta to'liq to'ldirilganmi (avtomatik taqsimlash uchun). */
/** Me'yoriy vaqt (daqiqa): faqat belgilangan lavozimlar, musbat butun sonlar. */
export function cleanNorms(norms, roles) {
  const out = {};
  for (const r of TYPE_ROLES) {
    const m = Math.round(Number(norms?.[r]));
    if ((!roles || roles.includes(r)) && Number.isFinite(m) && m > 0) out[r] = m;
  }
  return out;
}
export const normsTotal = (norms) => Object.values(norms || {}).reduce((a, b) => a + (Number(b) || 0), 0);
/** 80 → "1 soat 20 daqiqa" (qisqa: "1 s 20 d"). */
export function fmtDuration(t, min, short = false) {
  const m = Math.round(Number(min) || 0);
  if (m <= 0) return '—';
  const h = Math.floor(m / 60); const r = m % 60;
  const H = t(short ? 'types.hShort' : 'types.hours'); const M = t(short ? 'types.mShort' : 'types.minutes');
  return [h ? `${h} ${H}` : '', r ? `${r} ${M}` : ''].filter(Boolean).join(' ');
}

export const isTypeFilled = (x) => !!x?.toifa && !!periodOptionOf(x) && !x.period_auto && (x.period_mode === 'burnout' || x.roles?.length > 0);

/**
 * Kelishilgan qoida: bo'shliqlarsiz, katta harf, vergul → nuqta, tire bo'lmasa
 * bosh harflar va birinchi raqam orasiga tire ("Пр 5а" → "ПР-5А", "ИМШ1-0,3" → "ИМШ1-0.3").
 */
export function canonRaw(name) {
  const n = normalizeRelayName(String(name ?? '').replace(/,/g, '.'));
  if (!n) return '';
  return n.includes('-') ? n : n.replace(/^([^\d]+)(\d)/, '$1-$2');
}

/** Taqqoslash kaliti: tire, "/" va nuqtasiz ("НМШ2 4000" = "НМШ-24000" = "НМШ2-4000"). */
// Lotin harflari kirilga o'xshashlari bilan almashtiriladi — faqat solishtirish uchun ("MOTOR" = "МОТОР", "MT-2" = "МТ-2")
const LAT2CYR = { A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х', Y: 'У' };
const toCyr = (s) => s.replace(/[ABCEHKMOPTXY]/g, (ch) => LAT2CYR[ch]);
export const looseKey = (s) => toCyr(canonRaw(s)).replace(/[-./]/g, '');

/** Kartalardan tez qidirish uchun indeks. */
export function buildTypeIndex(types) {
  const byType = new Map();
  const byAlias = new Map();
  const byLoose = new Map();
  for (const t of types) {
    byType.set(t.type, t);
    const lk = looseKey(t.type);
    if (!byLoose.has(lk)) byLoose.set(lk, t.type);
    for (const a of t.aliases || []) {
      byAlias.set(canonRaw(a), t.type);
      byAlias.set(looseKey(a), t.type);
    }
  }
  return { byType, byAlias, byLoose };
}

/**
 * Kiritilgan nomni ma'lumotnomadagi turga moslaydi.
 * Qaytaradi: { type: to'g'ri nom, known: ma'lumotnomada bormi }.
 */
export function resolveType(raw, index) {
  const c = canonRaw(raw);
  if (!c) return { type: '', known: false };
  if (!index) return { type: c, known: false };
  if (index.byType.has(c)) return { type: c, known: true };
  const viaAlias = index.byAlias.get(c) || index.byAlias.get(looseKey(c));
  if (viaAlias) return { type: viaAlias, known: true };
  const viaLoose = index.byLoose.get(looseKey(c));
  if (viaLoose) return { type: viaLoose, known: true };
  return { type: c, known: false };
}

/** Nom maydoni uchun maslahatlar: avval boshi mos keladiganlar, keyin ichida uchraydiganlar. */
export function suggestTypes(query, types, counts, limit = 8) {
  const q = canonRaw(query);
  if (!q) return [];
  const lq = q.replace(/[-./]/g, '');
  const scored = [];
  for (const t of types) {
    const lt = t.type.replace(/[-./]/g, '');
    const aliasHit = (t.aliases || []).some((a) => looseKey(a).startsWith(lq));
    let score = -1;
    if (t.type.startsWith(q) || lt.startsWith(lq)) score = 3;
    else if (aliasHit) score = 2;
    else if (lt.includes(lq)) score = 1;
    if (score >= 0) scored.push({ ...t, score, count: counts?.[t.type] || 0 });
  }
  return scored.sort((a, b) => b.score - a.score || b.count - a.count || a.type.localeCompare(b.type)).slice(0, limit);
}

// ── Baza ────────────────────────────────────────────────────────────────────────
export async function fetchRelayTypes() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('txk_relay_types').select('*').order('type').range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

export async function saveRelayType(row) {
  const payload = {
    type: row.type,
    aliases: [...new Set((row.aliases || []).map((a) => String(a).trim()).filter(Boolean))],
    period_years: row.period_mode && row.period_mode !== 'fixed' ? null : (row.period_years === '' || row.period_years == null ? null : Number(row.period_years)),
    period_mode: row.period_mode || 'fixed',
    period_auto: !!row.period_auto,
    toifa: row.toifa || null,
    roles: TYPE_ROLES.filter((r) => (row.roles || []).includes(r)),
    specs: (row.specs || []).map((s) => ({ k: String(s.k || '').trim(), v: String(s.v || '').trim() })).filter((s) => s.k || s.v),
    norms: cleanNorms(row.norms, row.roles || []),
    updated_at: new Date().toISOString(),
    updated_by: 'ADMIN',
  };
  const { data, error } = await supabase.from('txk_relay_types').upsert(payload).select().single();
  if (error) throw error;
  return data;
}

/** Bir nechta turga bir xil qiymat (lavozimlar va/yoki muddat). */
export async function bulkUpdateTypes(typeNames, patch) {
  const body = { ...patch, updated_at: new Date().toISOString(), updated_by: 'ADMIN' };
  for (let i = 0; i < typeNames.length; i += 200) {
    const { error } = await supabase.from('txk_relay_types').update(body).in('type', typeNames.slice(i, i + 200));
    if (error) throw error;
  }
}

/** "Тип изделия<TAB>реле ..." yoki "Род тока: постоянный" ko'rinishidagi matnni qatorlarga ajratadi. */
export function parseSpecsText(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = line.split(/\t+|\s{2,}|:\s+/);
    if (m.length >= 2) return { k: m[0].trim(), v: m.slice(1).join(' ').trim() };
    return { k: line, v: '' };
  });
}

/** Muddat tanlovini kartaga yoziladigan maydonlarga aylantiradi. */
export function periodPatch(option) {
  if (option === 'location') return { period_mode: 'location', period_years: null };
  if (option === 'burnout') return { period_mode: 'burnout', period_years: null };
  if (!option) return { period_mode: 'fixed', period_years: null };
  return { period_mode: 'fixed', period_years: Number(option) };
}

/** Ikki turni birlashtirish (bazada: relelar nomi, karta, reja sonlari). Faqat admin. */
export async function mergeTypes(from, to) {
  const { data, error } = await supabase.rpc('txk_merge_types', { p_from: from, p_to: to });
  if (error) throw error;
  return data;
}

/** Harflar va birinchi tire orasidagi raqamni olib tashlaydi: "КШ1-280" → "КШ-280" (bo'lmasa null). */
const dropDigit = (t) => { const m = /^([^\d-]+)\d-(\d.*)$/.exec(t); return m ? `${m[1]}-${m[2]}` : null; };
const simCache = new WeakMap();
function similarIndex(types) {
  let idx = simCache.get(types);
  if (idx) return idx;
  const byLoose = new Map(); const byDrop = new Map(); const byType = new Map();
  for (const x of types) {
    byType.set(x.type, x);
    const lk = looseKey(x.type);
    (byLoose.get(lk) || byLoose.set(lk, []).get(lk)).push(x);
    const d = dropDigit(x.type);
    if (d) (byDrop.get(d) || byDrop.set(d, []).get(d)).push(x);
  }
  // Harfi farq qiladiganlar: raqamlari bir xil, harflari 1 ta (uzun so'zlarda 2 ta) farq qiladi ("МАТОР" ↔ "МОТОР")
  const typo = new Map();
  const byDigits = new Map();
  for (const x of types) { const k = x.type.replace(/\D/g, ''); (byDigits.get(k) || byDigits.set(k, []).get(k)).push(x); }
  for (const group of byDigits.values()) {
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
      const a2 = letterPart(group[i].type); const b2 = letterPart(group[j].type);
      if (a2.length < 3 || b2.length < 3 || a2 === b2) continue;
      const lim = Math.min(a2.length, b2.length) >= 7 ? 2 : 1;
      if (Math.abs(a2.length - b2.length) > lim || levenshtein(a2, b2) > lim) continue;
      (typo.get(group[i].type) || typo.set(group[i].type, []).get(group[i].type)).push(group[j]);
      (typo.get(group[j].type) || typo.set(group[j].type, []).get(group[j].type)).push(group[i]);
    }
  }
  idx = { byLoose, byDrop, byType, typo };
  simCache.set(types, idx);
  return idx;
}

const letterPart = (t) => toCyr(t).replace(/[^A-ZА-ЯЁЎҚҒҲ]/g, '');
function levenshtein(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Shu turga o'xshash turlar (birlashtirish uchun maslahat):
 *  - nomida bitta raqam tushib qolgan: "КШ-280" ↔ "КШ1-280";
 *  - tire/"/"/nuqtasiz bir xil: "ИВГ-В" ↔ "ИВГВ".
 */
export function similarTypes(type, types, counts = {}) {
  const { byLoose, byDrop, byType, typo } = similarIndex(types);
  const out = new Map();
  for (const x of byLoose.get(looseKey(type)) || []) if (x.type !== type) out.set(x.type, x);
  for (const x of byDrop.get(type) || []) if (x.type !== type) out.set(x.type, x);   // "КШ-280" kartasida "КШ1-280"
  const d = dropDigit(type);
  if (d && byType.has(d)) out.set(d, byType.get(d));                                 // "КШ1-280" kartasida "КШ-280"
  const res = [...out.values()].map((x) => ({ ...x, kind: 'same', count: counts[x.type] || 0 }));
  for (const x of typo.get(type) || []) if (!out.has(x.type)) res.push({ ...x, kind: 'typo', count: counts[x.type] || 0 });
  return res.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'same' ? -1 : 1) || b.count - a.count);
}
