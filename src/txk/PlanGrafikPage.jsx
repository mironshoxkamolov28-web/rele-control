import { useState, useEffect, useMemo, useCallback } from 'react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import { Modal } from '../components';
import { registerPdfFont } from '../relayHelpers.js';
import { formatMonth } from '../i18n.js';
import {
  fetchPlans, fetchPlanData, generatePlan, setPlanStatus, adjustItem, setQuota,
  summarizePlan, splitEvenly, todayISO, errorCode, isMissingTable,
  typePeriodGroups, PERIOD_GROUPS, PERIOD_LABELS, isPlombir, txkType,
  setStationItem, createManualPlan, STATION_GROUPS, STATION_GROUP_LABELS,
} from './api.js';
import { printPlanPDF, printWorkPlanPDF, printStationPlanPDF } from './pdf.js';
import StationPlanView from './StationPlanView.jsx';
import WorkPlanMatrix from './WorkPlanMatrix.jsx';
import { isTypeFilled, buildTypeIndex, resolveType } from './relayTypes.js';
import RelayNameInput from './RelayNameInput.jsx';
import { TxkStats, WorkerBreakdown, inputCls, btnPrimary, btnGhost } from './components.jsx';

function defaultMonth() {
  const d = new Date();
  // Oyning 25-sanasidan keyin keyingi oy rejasi bilan ishlash qulayroq (TZ 3.2)
  if (d.getDate() >= 25) d.setMonth(d.getMonth() + 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function nextMonthStart(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}
function readApprover() {
  try {
    const v = { title: 'ШЧГ-7', name: '', shns: '', ...JSON.parse(localStorage.getItem('rc_txk_pdf_signers') || '{}') };
    return { ...v, name: v.name || 'Авезов З.А.' };
  } catch { return { title: 'ШЧГ-7', name: 'Авезов З.А.', shns: '' }; }
}
function lastDayOfMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${y}-${String(m).padStart(2, '0')}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

const SEXES = ['kip-smb', 'grzamena'];
const WORKSHOP_PDF = { 'kip-smb': 'КИП СМБ', grzamena: 'ГР ЗАМЕНА' };

export default function PlanGrafikPage({ t, lang, relays, stations = [], mexaniklar: allMexaniklar, relayTypes = [], pushToast, getStationName }) {
  const [sex, setSexState] = useState(() => { try { return localStorage.getItem('rc_plan_sex') || 'kip-smb'; } catch { return 'kip-smb'; } });
  const setSex = (v) => { setSexState(v); try { localStorage.setItem('rc_plan_sex', v); } catch {} };
  // Faqat shu sex ishchilari (ism/lavozimni aniqlash uchun esa hammasi kerak)
  const mexaniklar = useMemo(() => allMexaniklar.filter((m) => (m.sex || 'kip-smb') === sex), [allMexaniklar, sex]);
  const cardOf = useMemo(() => new Map(relayTypes.map((x) => [x.type, x])), [relayTypes]);
  const typeIndex = useMemo(() => buildTypeIndex(relayTypes), [relayTypes]);
  const [month, setMonth] = useState(defaultMonth);
  const [plans, setPlans] = useState([]);
  const [data, setData] = useState({ items: [], quotas: [], jobs: [], stationItems: [] });
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('plan');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(null);

  const [adjustTarget, setAdjustTarget] = useState(null); // { type, adjust, isNew }
  const [assignType, setAssignType] = useState(null);
  const [autoOpen, setAutoOpen] = useState(false);
  const [jobFilter, setJobFilter] = useState('all');
  const [includeOverdue, setIncludeOverdue] = useState(false);

  const [year, mon] = month.split('-').map(Number);
  const plan = plans.find((p) => p.year === year && p.month === mon && (p.sex || 'kip-smb') === sex) || null;
  const today = todayISO();
  const dueDefault = lastDayOfMonth(month);

  const relayById = useMemo(() => Object.fromEntries(relays.map((r) => [r.id, r])), [relays]);
  const workerName = useCallback((id) => allMexaniklar.find((m) => m.id === id)?.name || id || '—', [allMexaniklar]);
  const roleOf = useCallback((id) => allMexaniklar.find((m) => m.id === id)?.lavozim || null, [allMexaniklar]);
  const summary = useMemo(() => summarizePlan(data.items, data.quotas, data.jobs, today, roleOf), [data, today, roleOf]);
  const isExcludedStation = useCallback((id) => /(kip|zamena)/i.test(`${id} ${getStationName(id)}`), [getStationName]);
  const typeGroups = useMemo(() => typePeriodGroups(relays, nextMonthStart(month), txkType, isExcludedStation),
    [relays, month, isExcludedStation]);
  // Kartadagi muddat bo'yicha ustun (qo'lda reja uchun ham boshlang'ich taklif)
  const cardGroup = useCallback((type) => {
    const c = cardOf.get(type);
    if (c?.period_mode === 'location') return '10_15';
    if (c?.period_mode === 'fixed' && c.period_years) {
      const y = Number(c.period_years);
      return y < 2 ? 'god' : y < 4 ? '3x' : y < 7.5 ? '5' : '10_15';
    }
    return 'god';
  }, [cardOf]);
  const itemGrp = useMemo(() => Object.fromEntries((data.items || []).filter((i) => i.grp).map((i) => [i.relay_type, i.grp === 'blok' ? 'other' : i.grp])), [data.items]);
  const groupOf = useCallback((type) => {
    if (itemGrp[type]) return itemGrp[type];
    const c = cardOf.get(type);
    if (c?.period_mode === 'location') return '10_15';
    if (c?.period_mode === 'fixed' && c.period_years) {
      const y = Number(c.period_years);
      return y < 2 ? 'god' : y < 4 ? '3x' : y < 7.5 ? '5' : '10_15';
    }
    return typeGroups[type] || 'other';
  }, [cardOf, typeGroups, itemGrp]);
  const orderedTypes = useMemo(() => [...summary.types].sort((a, b) =>
    PERIOD_GROUPS.indexOf(groupOf(a.type)) - PERIOD_GROUPS.indexOf(groupOf(b.type)) || b.required - a.required || a.type.localeCompare(b.type)),
  [summary, groupOf]);
  const [signersOpen, setSignersOpen] = useState(null); // 'plan' | 'work'
  const atPlombir = useMemo(() => data.jobs.filter((j) => j.status === 'repaired'), [data.jobs]);
  const jobsSorted = useMemo(() => [...data.jobs]
    .filter((j) => jobFilter === 'all' || (jobFilter === 'repaired' ? j.status === 'repaired' : j.status === 'closed'))
    .sort((a, b) => (b.closed_at || b.repaired_at || b.created_at || '').localeCompare(a.closed_at || a.repaired_at || a.created_at || '')),
  [data.jobs, jobFilter]);
  // Ta'tildagi ishchilar yangi biriktirishda chiqmaydi (oldin son berilgan bo'lsa — ko'rinadi, tuzatish uchun)
  const assignableMexaniklar = useMemo(() => mexaniklar.filter((m) => !m.on_leave || data.quotas.some((q) => q.mexanik_id === m.id)),
    [mexaniklar, data.quotas]);
  const workerLoad = useMemo(() => Object.fromEntries(summary.workers.map((w) => [w.id, w.assigned - w.done])), [summary]);

  const showError = (e) => {
    const code = e?.txk || errorCode(e);
    const key = `txk.err.${code}`;
    const msg = t(key);
    pushToast(msg === key ? String(code) : msg, 'error');
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const ps = await fetchPlans();
      setPlans(ps); setMissing(false);
      const p = ps.find((x) => x.year === year && x.month === mon && (x.sex || 'kip-smb') === sex);
      setData(p ? await fetchPlanData(p.id) : { items: [], quotas: [], jobs: [], stationItems: [] });
    } catch (e) {
      if (isMissingTable(e)) setMissing(true); else showError(e);
    } finally {
      setLoading(false);
    }
  }, [year, mon, sex]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (plan?.manual) setTab('stations'); }, [plan?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn, okMsg) => {
    setBusy(true);
    try {
      const res = await fn();
      if (okMsg) pushToast(typeof okMsg === 'function' ? okMsg(res) : okMsg, 'success');
      await load();
      return res;
    } catch (e) {
      showError(e);
      await load();
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  const visibleTypes = useMemo(() => {
    const q = search.trim().toUpperCase().replace(/\s+/g, '');
    return q ? orderedTypes.filter((x) => x.type.includes(q)) : orderedTypes;
  }, [orderedTypes, search]);

  // ── Eksport ──
  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary.types.map((x, i) => ({
      '№': i + 1,
      [t('txk.col.type')]: x.type,
      [t('txk.stats.required')]: x.required,
      [t('txk.carried')]: x.overdue,
      [t('txk.matrix.period')]: PERIOD_LABELS[groupOf(x.type)],
      [t('txk.matrix.repairTotal')]: x.assignedRepair,
      [t('txk.matrix.plombirTotal')]: x.assignedPlombir,
      [t('txk.stats.done')]: x.done,
      [t('txk.result.faulty')]: x.faulty,
      [t('txk.col.stations')]: Object.entries(x.stations).map(([s, n]) => `${getStationName(s)}: ${n}`).join(', '),
    }))), t('txk.tab.plan').slice(0, 30));
    const qRows = [];
    summary.workers.forEach((w) => Object.entries(w.byType).forEach(([type, bt]) => qRows.push({
      [t('txk.col.worker')]: workerName(w.id), [t('txk.col.type')]: type,
      [t('txk.col.quantity')]: bt.quantity, [t('txk.col.due')]: bt.quota?.due_date || '',
      [t('txk.stats.done')]: bt.done, [t('txk.w.atPlombir')]: bt.pending,
    })));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(qRows), t('txk.stats.byWorker').slice(0, 30));
    // Qog'ozdagi "иш режаси" ko'rinishi: qatorlarda ishchilar, ustunlarda turlar
    const matrixTypes = orderedTypes.filter((x) => x.assigned > 0).map((x) => x.type);
    const qty = Object.fromEntries(data.quotas.map((q) => [`${q.mexanik_id}|${q.relay_type}`, q.quantity]));
    const mRows = mexaniklar.filter((m) => data.quotas.some((q) => q.mexanik_id === m.id)).map((m, i) => ({
      '№': i + 1, 'Ф.И.Ш': m.name, ...Object.fromEntries(matrixTypes.map((type) => [type, qty[`${m.id}|${type}`] || ''])),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mRows), t('txk.tab.matrix').slice(0, 30));
    XLSX.writeFile(wb, `reja-${month}.xlsx`);
  };

  const printOfficial = async (kind, signers) => {
    try { localStorage.setItem('rc_txk_pdf_signers', JSON.stringify(signers)); } catch {}
    setSignersOpen(null);
    if (kind === 'stations') {
      await printStationPlanPDF({ year, month: mon, items: data.stationItems || [], groups: STATION_GROUPS, groupLabels: STATION_GROUP_LABELS,
        stationName: getStationName, approver: signers, workshop: WORKSHOP_PDF[sex] });
    } else if (kind === 'plan') {
      await printPlanPDF({ year, month: mon, types: orderedTypes, groupOf, stationName: getStationName, approver: signers, workshop: WORKSHOP_PDF[sex] });
    } else {
      const typesOrdered = orderedTypes.filter((x) => x.assigned > 0).map((x) => x.type);
      const qty = Object.fromEntries(data.quotas.map((q) => [`${q.mexanik_id}|${q.relay_type}`, q.quantity]));
      const order = ['elektromontyor', 'elektromexanik', 'pravaplombir', ''];
      const workers = mexaniklar.filter((m) => data.quotas.some((q) => q.mexanik_id === m.id))
        .sort((a, b) => order.indexOf(a.lavozim || '') - order.indexOf(b.lavozim || '') || a.name.localeCompare(b.name));
      await printWorkPlanPDF({ year, month: mon, typesOrdered, workers, quantityOf: (w, type) => qty[`${w}|${type}`] || 0, approver: { title: 'ШЧГ', name: signers.name }, shns: signers.shns, workshop: WORKSHOP_PDF[sex] });
    }
  };

  const printWorkerPDF = async (w) => {
    const doc = new jsPDF();
    await registerPdfFont(doc);
    let y = 18;
    doc.setFont('Roboto', 'bold'); doc.setFontSize(15); doc.text(String(workerName(w.id)), 14, y); y += 8;
    doc.setFont('Roboto', 'normal'); doc.setFontSize(10);
    doc.text(t('txk.export.title', formatMonth(month, lang)), 14, y); y += 6;
    doc.text(`${t('txk.stats.assigned')}: ${w.assigned} · ${t('txk.stats.done')}: ${w.done}`, 14, y); y += 10;
    doc.setFont('Roboto', 'bold');
    doc.text('№', 14, y); doc.text(t('txk.col.type'), 24, y); doc.text(t('txk.col.quantity'), 110, y);
    doc.text(t('txk.col.due'), 140, y); doc.text(t('txk.stats.done'), 175, y);
    y += 2; doc.line(14, y, 196, y); y += 6;
    doc.setFont('Roboto', 'normal');
    Object.entries(w.byType).filter(([, bt]) => bt.quantity).sort((a, b) => b[1].quantity - a[1].quantity)
      .forEach(([type, bt], i) => {
        if (y > 280) { doc.addPage(); y = 18; }
        doc.text(String(i + 1), 14, y); doc.text(type, 24, y); doc.text(String(bt.quantity), 110, y);
        doc.text(bt.quota?.due_date || '', 140, y); doc.text(String(bt.done), 175, y); y += 7;
      });
    y += 4; doc.line(14, y, 196, y); y += 6;
    doc.setFont('Roboto', 'bold'); doc.text(`${t('txk.stats.total')}: ${w.assigned}`, 14, y);
    doc.save(`reja-${month}-${w.id}.pdf`);
  };

  if (missing) {
    return <div className="glass rounded-2xl p-8 text-center"><p className="text-amber-400 font-semibold">{t('txk.err.migration')}</p></div>;
  }

  const unassignedTotal = summary.types.reduce((s, x) => s + Math.max(0, x.required - x.assignedPlombir), 0);
  const leaveCount = mexaniklar.filter((m) => m.on_leave).length;
  const genMsg = (r) => t('txk.plan.generated2', r?.relays ?? 0, r?.types ?? 0, r?.overdue_skipped ?? 0, r?.no_toifa ?? 0);
  const tbBtn = 'inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-white/70 transition hover:bg-white/10 disabled:opacity-50';
  const statusTone = plan?.status === 'approved' ? 'bg-emerald-400/25' : plan?.status === 'closed' ? 'bg-white/10' : 'bg-amber-300/25';

  return (
    <div className="space-y-5 animate-fade-in">
      {/* ── Tepa: gradient kartochka (oy, sex, holat, foiz) ── */}
      <section className="dash-hero brand-grad relative overflow-hidden rounded-3xl p-5 sm:p-6">
        <div className="relative z-[1] flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-white/15 p-1">
                {SEXES.map((x) => (
                  <button key={x} onClick={() => setSex(x)}
                    className={`rounded-lg px-3.5 py-1.5 text-sm font-bold transition ${sex === x ? 'bg-white text-indigo-600 shadow' : 'text-white hover:bg-white/10'}`}>
                    {t(`sex.${x}`)}
                  </button>
                ))}
              </div>
              {plan && <span className={`rounded-full px-3 py-1 text-xs font-bold text-white ${statusTone}`}>{plan.status === 'approved' ? '✓ ' : ''}{t(`txk.plan.${plan.status}`)}</span>}
              <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)}
                className="rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-sm font-semibold text-white outline-none [color-scheme:dark]" />
            </div>
            <h2 className="text-2xl font-black tracking-tight text-white sm:text-3xl">{formatMonth(month, lang)} · {t('nav.planGrafik')}</h2>
            <p className="text-sm text-white/80">
              {t(sex === 'grzamena' ? 'types.toifa.kontaktsiz' : 'types.toifa.kontaktli')}
              {plan && <> · {t('txk.hero.types', summary.types.length)} · {t('txk.hero.workers', mexaniklar.length, leaveCount)}</>}
            </p>
            {plan && (
              <div className="flex flex-wrap gap-2.5">
                {[[t('txk.stats.required'), summary.required], [t('txk.stats.assigned'), summary.required - unassignedTotal], [t('txk.stats.done'), summary.done], [t('txk.w.atPlombir'), atPlombir.length]].map(([label, v]) => (
                  <div key={label} className="min-w-[7.5rem] rounded-2xl border border-white/20 bg-white/15 px-4 py-2.5">
                    <p className="text-2xl font-black text-white">{v}</p>
                    <p className="text-xs text-white/80">{label}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
          {plan && <HeroRing percent={summary.percent} label={t('txk.hero.done')} />}
        </div>
      </section>

      {loading ? (
        <div className="glass rounded-2xl p-12 text-center text-white/40">{t('common.loading')}</div>
      ) : !plan ? (
        <div className="glass rounded-2xl p-10 text-center space-y-4">
          <p className="text-lg font-semibold text-white/70">{t('txk.plan.none')}</p>
          <p className="text-sm text-white/40 max-w-lg mx-auto">{t('txk.plan.noneHint')}</p>
          <OverdueToggle t={t} value={includeOverdue} onChange={setIncludeOverdue} />
          <div className="flex flex-wrap justify-center gap-3">
            <button disabled={busy} className={btnPrimary} onClick={() => run(() => createManualPlan(year, mon, sex), t('sp.created'))}>
              ✍ {t('sp.createManual')}
            </button>
            <button disabled={busy} className={btnGhost} onClick={() => run(() => generatePlan(year, mon, includeOverdue, sex), genMsg)}>
              {t('txk.plan.generate')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* ── Yorliqlar va barcha amallar bitta qatorda ── */}
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex overflow-x-auto rounded-2xl bg-white/5 p-1">
              {[['stations', t('sp.tab'), (data.stationItems || []).length], ['plan', t('txk.tab.plan'), summary.types.length], ['matrix', t('txk.tab.matrix')], ['workers', t('txk.tab.workers'), summary.workers.length], ['jobs', t('txk.tab.jobs'), data.jobs.length], ['stats', t('txk.stats.title')]].map(([k, label, n]) => (
                <button key={k} onClick={() => setTab(k)}
                  className={`whitespace-nowrap rounded-xl px-4 py-2 text-sm font-bold transition ${tab === k ? 'bg-indigo-500 text-white shadow' : 'text-white/60 hover:text-white'}`}>
                  {label}{n != null && <span className={`ml-1.5 text-xs font-semibold ${tab === k ? 'text-white/80' : 'text-white/40'}`}>{n}</span>}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {plan.status === 'draft' && <button disabled={busy} className={btnPrimary} onClick={async () => { await run(() => setPlanStatus(plan.id, 'approved'), t('txk.plan.approved')); setAutoOpen(true); }}>✓ {t('txk.plan.approve')}</button>}
              {plan.status === 'approved' && <button disabled={busy} className={tbBtn} onClick={() => setAutoOpen(true)}>⚡ {t('txk.byCards')}</button>}
              {summary.types.length > 0 && <>
                <button onClick={() => setSignersOpen('plan')} className={`${tbBtn} text-red-400`}>📄 PDF: ПЛАН</button>
                {data.quotas.length > 0 && <button onClick={() => setSignersOpen('work')} className={`${tbBtn} text-red-400`}>📄 PDF: Иш режаси</button>}
                <button onClick={exportExcel} className={`${tbBtn} text-emerald-400`}>📊 {t('txk.export.excel')}</button>
              </>}
              {plan.status !== 'closed' && <button disabled={busy} className={tbBtn} onClick={() => setAdjustTarget({ type: '', adjust: 0, isNew: true })}>＋ {t('txk.plan.addType')}</button>}
              <PlanMenu t={t} busy={busy} plan={plan} manual={!!plan.manual} hasQuotas={data.quotas.length > 0} includeOverdue={includeOverdue} setIncludeOverdue={setIncludeOverdue}
                onRegenerate={() => run(() => generatePlan(year, mon, includeOverdue, sex), genMsg)}
                onStatus={(st, msg) => run(() => setPlanStatus(plan.id, st), msg ? t(msg) : undefined)} />
            </div>
          </div>
          <p className="text-sm text-white/50">
            {plan.status === 'draft' && t('txk.plan.draftHint')}
            {plan.status === 'approved' && (atPlombir.length > 0
              ? <span className="font-semibold text-violet-400">{t('txk.atPlombirQueue', atPlombir.length)}</span>
              : unassignedTotal > 0 ? <span className="text-amber-400">{t('txk.plan.unassignedLeft', unassignedTotal)}</span> : <span className="text-emerald-400">✓ {t('txk.plan.allAssigned')}</span>)}
            {plan.status === 'closed' && t('txk.plan.closedHint')}
          </p>

          {tab === 'stations' && (
            <StationPlanView t={t} items={data.stationItems || []} stations={stations} relayTypes={relayTypes} typeIndex={typeIndex}
              groupOfType={cardGroup} getStationName={getStationName} editable={plan.status !== 'closed'} busy={busy}
              onSet={async (sid, type, qty, grp) => (await run(() => setStationItem(plan.id, sid, type, qty, grp))) !== undefined}
              onPrint={() => setSignersOpen('stations')} />
          )}
          {tab === 'matrix' && (
            <WorkPlanMatrix t={t} types={orderedTypes.filter((x) => x.required > 0 || x.assigned > 0)} groupOf={groupOf}
              mexaniklar={assignableMexaniklar} quotas={data.quotas} summary={summary} editable={plan.status === 'approved'}
              defaultDue={dueDefault} busy={busy}
              onSave={(changes, due) => run(async () => {
                for (const c of changes) await setQuota(plan.id, c.worker, c.type, c.quantity, due);
                return changes.length;
              }, t('txk.saved'))} />
          )}
          {tab === 'matrix' && plan.status === 'draft' && <p className="text-xs text-amber-400">{t('txk.matrix.approveFirst')}</p>}

          {tab === 'workers' && <WorkerBreakdown t={t} summary={summary} getWorkerName={workerName} getRole={roleOf} onPrint={printWorkerPDF} />}

          {tab === 'stats' && <TxkStats t={t} summary={summary} getStationName={getStationName} getWorkerName={workerName} />}

          {tab === 'plan' && (
            <>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('txk.searchType')} className={inputCls} />
              {visibleTypes.length === 0 ? (
                <div className="glass rounded-2xl p-10 text-center text-white/40">{t('common.noSearchResults')}</div>
              ) : (
                <div className="glass rounded-2xl overflow-hidden divide-y divide-white/5">
                  <div className="hidden sm:grid grid-cols-[1fr,4.5rem,4.5rem,4.5rem,15rem,auto] gap-3 bg-white/[0.03] px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-white/50">
                    <span>{t('txk.col.type')}</span>
                    <span className="text-right">{t('txk.stats.required')}</span>
                    <span className="text-right">{t('txk.col.toRepair')}</span>
                    <span className="text-right">{t('txk.col.toPlombir')}</span>
                    <span>{t('txk.stats.title')}</span>
                    <span className="w-28" />
                  </div>
                  {visibleTypes.map((x, i) => (
                    <div key={x.type}>
                      {(i === 0 || groupOf(visibleTypes[i - 1].type) !== groupOf(x.type)) && (
                        <div className="bg-indigo-500/[0.07] px-4 py-1.5 text-xs font-black tracking-wider text-indigo-400">
                          {PERIOD_LABELS[groupOf(x.type)]}
                          <span className="ml-2 font-semibold text-white/40">· {visibleTypes.filter((y) => groupOf(y.type) === groupOf(x.type)).reduce((s2, y) => s2 + y.required, 0)} {t('txk.pcs')}</span>
                        </div>
                      )}
                      <div className={`grid grid-cols-[1fr,auto] sm:grid-cols-[1fr,4.5rem,4.5rem,4.5rem,15rem,auto] items-center gap-x-3 gap-y-1 px-4 py-2.5 hover:bg-indigo-500/5 ${i % 2 ? 'bg-white/[0.02]' : ''}`}>
                        <button className="text-left min-w-0" onClick={() => setExpanded(expanded === x.type ? null : x.type)}>
                          <p className="font-mono text-sm font-semibold text-white truncate">{x.type}</p>
                          <p className="text-[11px] text-white/40">
                            {t('txk.stationsCount', Object.keys(x.stations).length)}
                            {x.overdue > 0 && <span className="ml-2 rounded bg-red-500/15 px-1.5 py-0.5 font-bold text-red-400">{t('txk.carried')}: {x.overdue}</span>}
                            {!isTypeFilled(cardOf.get(x.type)) && <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 font-bold text-amber-400">⚠ {t('txk.cardMissing')}</span>}
                            {x.adjust !== 0 && <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-white/60">{x.adjust > 0 ? '+' : ''}{x.adjust} ({t('txk.manual').toLowerCase()})</span>}
                          </p>
                        </button>
                        <span className="text-right text-lg font-black text-white sm:text-base">{x.required}</span>
                        <span className={`hidden sm:block text-right ${!x.assignedRepair ? 'text-white/25' : x.assignedRepair === x.required ? 'text-emerald-400' : x.assignedRepair < x.required ? 'text-amber-400' : 'text-orange-400'}`}>{x.assignedRepair || '–'}</span>
                        {cardOf.get(x.type) && !(cardOf.get(x.type).roles || []).includes('pravaplombir')
                          ? <span className="hidden sm:block text-right text-white/25" title={t('txk.selfCloseHint')}>–</span>
                          : <span className={`hidden sm:block text-right ${x.assignedPlombir === x.required ? 'text-emerald-400' : x.assignedPlombir < x.required ? 'text-amber-400' : 'text-orange-400'}`}>{x.assignedPlombir}</span>}
                        <RowProgress t={t} done={x.done} pending={x.pending} required={x.required} />
                        <div className="col-span-2 sm:col-span-1 flex justify-end gap-1.5 sm:w-28">
                          <span className="sm:hidden mr-auto w-full space-y-1 text-xs text-white/40"><RowProgress t={t} done={x.done} pending={x.pending} required={x.required} mobile />{t('txk.col.toRepair')}: {x.assignedRepair} · {t('txk.col.toPlombir')}: {x.assignedPlombir}</span>
                          {plan.status !== 'closed' && (
                            <button title={t('txk.adjust')} onClick={() => setAdjustTarget({ type: x.type, adjust: x.adjust, reason: x.adjustReason || '' })}
                              className="rounded-lg px-2 py-1 text-xs text-white/40 hover:bg-white/10 hover:text-white">±</button>
                          )}
                          {plan.status === 'approved' && (
                            <button onClick={() => setAssignType(x.type)} className="rounded-lg bg-indigo-500/10 px-2.5 py-1 text-xs font-bold text-indigo-400 hover:bg-indigo-500/20">{t('txk.assign')}</button>
                          )}
                        </div>
                      </div>
                      {expanded === x.type && (
                        <div className="bg-white/[0.02] px-4 py-3 space-y-2 text-xs">
                          {x.adjustReason && <p className="text-white/50">{t('txk.reason')}: {x.adjustReason}</p>}
                          <div className="flex flex-wrap gap-1.5">
                            {Object.entries(x.stations).sort((a, b) => b[1] - a[1]).map(([sid, n]) => (
                              <span key={sid} className="rounded-md bg-white/5 px-2 py-1 text-white/70">{getStationName(sid)}: <b>{n}</b></span>
                            ))}
                          </div>
                          {summary.workers.filter((w) => w.byType[x.type]?.quantity).map((w) => (
                            <p key={w.id} className="text-white/60">👤 {workerName(w.id)} — {w.byType[x.type].quantity} {t('txk.pcs')} · {t('txk.stats.done').toLowerCase()}: {w.byType[x.type].done}{w.byType[x.type].quota?.due_date ? ` · ${t('txk.col.due').toLowerCase()}: ${w.byType[x.type].quota.due_date}` : ''}</p>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'jobs' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {[['all', t('txk.filter.all')], ['repaired', `${t('txk.w.atPlombir')} (${atPlombir.length})`], ['closed', t('txk.w.closed')]].map(([k, label]) => (
                  <button key={k} onClick={() => setJobFilter(k)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${jobFilter === k ? 'bg-white/15 text-white' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}>{label}</button>
                ))}
              </div>
              {jobsSorted.length === 0 ? <div className="glass rounded-2xl p-10 text-center text-white/40">{t('txk.noTasks')}</div> : (
                <div className="glass rounded-2xl divide-y divide-white/5">
                  {jobsSorted.slice(0, 300).map((j) => {
                    const r = relayById[j.relay_id] || {};
                    return (
                      <div key={j.id} className="flex items-center gap-3 px-4 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-white truncate"><span className="font-mono font-semibold">№ {r.num || j.relay_id}</span> <span className="text-white/50">· {j.relay_type}</span></p>
                          <p className="text-[11px] text-white/40 truncate">
                            {j.repairer_id && <>🔧 {workerName(j.repairer_id)} → </>}🔏 {workerName(j.plombir_id)}
                            {' · '}{new Date(j.closed_at || j.repaired_at || j.created_at).toLocaleString()}
                            {j.comment ? ` · ${j.comment}` : ''}
                          </p>
                        </div>
                        {j.status === 'closed'
                          ? <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${j.result === 'faulty' ? 'bg-red-500/15 text-red-400' : 'bg-emerald-500/15 text-emerald-400'}`}>{t(`txk.result.${j.result}`)}</span>
                          : <span className="rounded-md bg-violet-500/15 px-2 py-0.5 text-[11px] font-bold text-violet-400">{t('txk.w.atPlombir')}</span>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Modallar */}
      {signersOpen && <SignersModal t={t} kind={signersOpen} onClose={() => setSignersOpen(null)} onPrint={printOfficial} />}

      {adjustTarget && plan && (
        <AdjustModal t={t} target={adjustTarget} types={relayTypes} typeIndex={typeIndex} item={summary.types.find((x) => x.type === adjustTarget.type)} busy={busy}
          onClose={() => setAdjustTarget(null)}
          onSave={async (raw, adjust, reason) => {
            // Yangi tur: ma'lumotnomadagi to'g'ri nomga keltiriladi (lotin "C" → kirill "С", "ДСШ12" → "ДСШ-12")
            const type = adjustTarget.isNew ? resolveType(raw, typeIndex).type : raw;
            await run(() => adjustItem(plan.id, type, adjust, reason)); setAdjustTarget(null);
          }} />
      )}

      {assignType && plan && (
        <AssignModal t={t} type={assignType} typeSummary={summary.types.find((x) => x.type === assignType)}
          mexaniklar={mexaniklar.filter((m) => !m.on_leave || data.quotas.some((q) => q.mexanik_id === m.id && q.relay_type === assignType))}
          quotas={data.quotas.filter((q) => q.relay_type === assignType)} workerLoad={workerLoad}
          defaultDue={dueDefault} busy={busy} onClose={() => setAssignType(null)}
          onSave={async (changes, due) => {
            await run(async () => { for (const [w, n] of Object.entries(changes)) await setQuota(plan.id, w, assignType, n, due); }, t('txk.saved'));
            setAssignType(null);
          }} />
      )}

      {autoOpen && plan && (
        <CardDistributeModal t={t} mexaniklar={mexaniklar} summary={summary} quotas={data.quotas} cardOf={cardOf}
          workerName={workerName} defaultDue={dueDefault} busy={busy} onClose={() => setAutoOpen(false)}
          onRun={async (plannedQuotas, due) => {
            await run(async () => { for (const p of plannedQuotas) await setQuota(plan.id, p.worker, p.type, p.quantity, due); return plannedQuotas.length; }, t('txk.saved'));
            setAutoOpen(false);
          }} />
      )}
    </div>
  );
}

function AdjustModal({ t, target, item, types, typeIndex, busy, onClose, onSave }) {
  const [type, setType] = useState(target.type);
  const [adjust, setAdjust] = useState(String(target.adjust || 0));
  const [reason, setReason] = useState(target.reason || '');
  const n = parseInt(adjust, 10) || 0;
  const due = item?.due || 0;
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-md">
      <form className="glass rounded-2xl p-6 space-y-4" onSubmit={(e) => { e.preventDefault(); if (type.trim() && (n === 0 || reason.trim())) onSave(type.trim(), n, reason.trim()); }}>
        <h3 className="text-lg font-bold text-white">{target.isNew ? t('txk.plan.addType') : t('txk.adjust')}</h3>
        {target.isNew ? (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">{t('txk.col.type')} *</label>
            <RelayNameInput t={t} autoFocus value={type} onChange={setType} types={types} typeIndex={typeIndex} className={`${inputCls} font-mono`} />
          </div>
        ) : <p className="font-mono text-white">{type} <span className="text-white/40 text-sm">· {t('txk.autoCount')}: {due}</span></p>}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{target.isNew ? t('txk.col.quantity') : t('txk.adjustLabel')}</label>
          <input type="number" value={adjust} onChange={(e) => setAdjust(e.target.value)} className={inputCls} />
          {!target.isNew && <p className="text-[11px] text-white/40">{t('txk.stats.required')}: {due} {n >= 0 ? '+' : '−'} {Math.abs(n)} = <b className="text-white">{Math.max(0, due + n)}</b></p>}
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.reason')}{n !== 0 ? ' *' : ''}</label>
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />
        </div>
        <div className="flex justify-end gap-3">
          <button type="button" className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" disabled={busy || !type.trim() || (n !== 0 && !reason.trim())} className={btnPrimary}>{t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}

function AssignModal({ t, type, typeSummary, mexaniklar, quotas, workerLoad, defaultDue, busy, onClose, onSave }) {
  const initial = useMemo(() => Object.fromEntries(quotas.map((q) => [q.mexanik_id, q.quantity])), [quotas]);
  const [values, setValues] = useState(() => Object.fromEntries(mexaniklar.map((m) => [m.id, String(initial[m.id] || '')])));
  const [due, setDue] = useState(quotas[0]?.due_date || defaultDue);
  const required = typeSummary?.required || 0;
  const totalOf = (plomb) => mexaniklar.filter((m) => isPlombir(m.lavozim) === plomb).reduce((s, m) => s + (parseInt(values[m.id], 10) || 0), 0);
  const repairTotal = totalOf(false);
  const plombirTotal = totalOf(true);
  const tone = (have) => (have === required ? 'text-emerald-400' : have > required ? 'text-orange-400' : 'text-amber-400');
  const changes = Object.fromEntries(mexaniklar
    .map((m) => [m.id, parseInt(values[m.id], 10) || 0])
    .filter(([id, n]) => n !== (initial[id] || 0) || (n > 0 && due !== (quotas.find((q) => q.mexanik_id === id)?.due_date || defaultDue))));
  // Teng bo'lish har bir bosqich uchun alohida: ta'mirlovchilar orasida va pravaplombirlar orasida
  const split = () => {
    const next = { ...values };
    [false, true].forEach((plomb) => {
      const group = mexaniklar.filter((m) => isPlombir(m.lavozim) === plomb);
      const chosen = group.filter((m) => (parseInt(values[m.id], 10) || 0) > 0).map((m) => m.id);
      if (!chosen.length && !plomb) return; // ta'mir bosqichi faqat son kiritilgan bo'lsa bo'linadi
      const ids = chosen.length ? chosen : group.map((m) => m.id);
      const parts = splitEvenly(required, ids, workerLoad);
      group.forEach((m) => { next[m.id] = parts[m.id] ? String(parts[m.id]) : ''; });
    });
    setValues(next);
  };
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-lg">
      <div className="glass rounded-2xl p-6 space-y-4">
        <div>
          <h3 className="text-lg font-bold text-white">{t('txk.assignTitle')}</h3>
          <p className="font-mono text-amber-400">{type}</p>
        </div>
        <div className="grid grid-cols-3 gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm">
          <span className="text-white/60">{t('txk.stats.required')}: <b className="text-white">{required}</b></span>
          <span className={`font-bold text-center ${repairTotal ? tone(repairTotal) : 'text-white/30'}`}>{t('txk.col.toRepair')}: {repairTotal}</span>
          <span className={`font-bold text-right ${tone(plombirTotal)}`}>{t('txk.col.toPlombir')}: {plombirTotal}</span>
        </div>
        <p className="text-[11px] text-white/40">{t('txk.assignHint')}</p>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.dueDate')}</label>
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={inputCls} />
        </div>
        <div className="max-h-80 overflow-y-auto space-y-3 pr-1">
          {['elektromontyor', 'elektromexanik', 'pravaplombir', ''].map((role) => {
            const group = mexaniklar.filter((m) => (m.lavozim || '') === role);
            if (!group.length) return null;
            return (
              <div key={role || 'none'} className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400/80 px-1">{role ? t(`txk.role.${role}`) : t('txk.role.unset')}</p>
                {group.map((m) => (
                  <div key={m.id} className="grid grid-cols-[1fr,auto] items-center gap-3 rounded-xl bg-white/[0.03] px-3 py-2 hover:bg-white/[0.06]">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{m.name}{m.on_leave && <span className="ml-2 text-[10px] font-semibold text-sky-300">🌴 {t('txk.onLeave')}</span>}</p>
                      <p className="text-[10px] text-white/40">{t('txk.inWorkNow', workerLoad[m.id] || 0)}</p>
                    </div>
                    <input type="number" min="0" inputMode="numeric" value={values[m.id]} placeholder="0"
                      onChange={(e) => setValues({ ...values, [m.id]: e.target.value })}
                      className="w-20 rounded-lg border border-white/10 bg-white/5 px-2 py-2 text-right text-sm font-bold text-white outline-none focus:border-amber-500/50" />
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap justify-between gap-3">
          <button className={btnGhost} onClick={split} title={t('txk.splitHint')}>⚖ {t('txk.split')}</button>
          <div className="flex gap-3">
            <button className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
            <button disabled={busy || Object.keys(changes).length === 0} className={btnPrimary} onClick={() => onSave(changes, due)}>{t('common.save')}</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Har bir turning taqsimlanmagan qoldig'ini tanlangan ishchilarga teng bo'ladi (mavjud sonlarga qo'shib). */
function AutoDistributeModal({ t, mexaniklar, summary, quotas, workerLoad, defaultDue, busy, onClose, onRun }) {
  const [workers, setWorkers] = useState(() => new Set());
  const [due, setDue] = useState(defaultDue);
  const ids = mexaniklar.filter((m) => workers.has(m.id)).map((m) => m.id);
  const planned = useMemo(() => {
    if (!ids.length) return [];
    const load = { ...workerLoad };
    const existing = Object.fromEntries(quotas.map((q) => [`${q.mexanik_id}|${q.relay_type}`, q.quantity]));
    const out = [];
    const roleIds = (plomb) => ids.filter((id) => isPlombir(mexaniklar.find((m) => m.id === id)?.lavozim) === plomb);
    summary.types.forEach((x) => {
      [[false, x.required - x.assignedRepair], [true, x.required - x.assignedPlombir]].forEach(([plomb, rest]) => {
        const stageIds = roleIds(plomb);
        if (rest <= 0 || !stageIds.length) return;
        Object.entries(splitEvenly(rest, stageIds, load)).forEach(([w, n]) => {
          if (!n) return;
          load[w] = (load[w] || 0) + n;
          out.push({ worker: w, type: x.type, add: n, quantity: (existing[`${w}|${x.type}`] || 0) + n });
        });
      });
    });
    return out;
  }, [ids.join(','), summary, quotas, workerLoad]); // eslint-disable-line react-hooks/exhaustive-deps
  const addByWorker = planned.reduce((acc, p) => ({ ...acc, [p.worker]: (acc[p.worker] || 0) + p.add }), {});
  const rest = summary.types.reduce((s, x) => s + Math.max(0, x.required - x.assignedPlombir), 0);
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-lg">
      <div className="glass rounded-2xl p-6 space-y-4">
        <h3 className="text-lg font-bold text-white">{t('txk.auto')}</h3>
        <p className="text-sm text-white/50">{t('txk.auto.scope', rest)}</p>
        <p className="text-[11px] text-white/40">{t('txk.auto.stagesHint')}</p>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.dueDate')}</label>
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={inputCls} />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.auto.workers')}</label>
          <div className="max-h-64 overflow-y-auto space-y-1">
            {mexaniklar.map((m) => (
              <label key={m.id} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-white/5 text-sm text-white/80">
                <span className="flex items-center gap-2">
                  <input type="checkbox" checked={workers.has(m.id)}
                    onChange={() => setWorkers((cur) => { const n = new Set(cur); n.has(m.id) ? n.delete(m.id) : n.add(m.id); return n; })} />
                  {m.name}
                  {m.lavozim && <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/60">{t(`txk.role.${m.lavozim}`)}</span>}
                </span>
                <span className="text-xs text-white/40">
                  {t('txk.openLoad', workerLoad[m.id] || 0)}
                  {addByWorker[m.id] ? <span className="ml-2 font-bold text-amber-400">+{addByWorker[m.id]}</span> : null}
                </span>
              </label>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-3">
          <button className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
          <button disabled={busy || !planned.length} className={btnPrimary} onClick={() => onRun(planned, due)}>{busy ? t('common.loading') : t('txk.auto.run')}</button>
        </div>
      </div>
    </Modal>
  );
}

/** Rasmiy PDF uchun imzo qo'yuvchilar (bir marta kiritiladi, eslab qolinadi). */
function SignersModal({ t, kind, onClose, onPrint }) {
  const [v, setV] = useState(readApprover);
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-md">
      <form className="glass rounded-2xl p-6 space-y-4" onSubmit={(e) => { e.preventDefault(); onPrint(kind, v); }}>
        <h3 className="text-lg font-bold text-white">{kind === 'work' ? 'PDF: Иш режаси' : 'PDF: ПЛАН'}</h3>
        <div className="grid grid-cols-[7rem,1fr] gap-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">{t('txk.pdf.approverTitle')}</label>
            <input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} className={inputCls} placeholder="ШЧГ-7" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">{t('txk.pdf.approverName')}</label>
            <input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} className={inputCls} placeholder="Ф.И.О." />
          </div>
        </div>
        {kind === 'work' && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60">ШНС</label>
            <input value={v.shns} onChange={(e) => setV({ ...v, shns: e.target.value })} className={inputCls} placeholder="Ф.И.О." />
          </div>
        )}
        <div className="flex justify-end gap-3">
          <button type="button" className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className={btnPrimary}>{t('txk.pdf.print')}</button>
        </div>
      </form>
    </Modal>
  );
}

function OverdueToggle({ t, value, onChange, compact }) {
  return (
    <label className={`flex items-center gap-2 text-white/60 ${compact ? 'text-xs' : 'justify-center text-sm'}`} title={t('txk.plan.includeOverdueHint')}>
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      {t('txk.plan.includeOverdue')}
    </label>
  );
}

/**
 * Kartalar bo'yicha avtomatik taqsimlash: har bir tur uchun kartadagi "Kim tekshiradi"
 * lavozimlarining har birida qoldiq son shu sexning ta'tilda bo'lmagan ishchilari orasida
 * teng bo'linadi (qoldiq — shu oyda yuklamasi eng kam ishchiga).
 */
export function planByCards(summary, quotas, cardOf, mexaniklar) {
  const active = mexaniklar.filter((m) => !m.on_leave);
  const roleOfId = Object.fromEntries(mexaniklar.map((m) => [m.id, m.lavozim]));
  const existing = Object.fromEntries(quotas.map((q) => [`${q.mexanik_id}|${q.relay_type}`, q.quantity]));
  const load = {};
  quotas.forEach((q) => { load[q.mexanik_id] = (load[q.mexanik_id] || 0) + q.quantity; });
  const planned = [];
  const noCard = [];
  const noWorkers = [];
  for (const x of summary.types) {
    if (x.required <= 0) continue;
    const card = cardOf.get(x.type);
    if (!isTypeFilled(card)) { noCard.push(x.type); continue; }
    for (const role of card.roles) {
      const ws = active.filter((m) => m.lavozim === role).map((m) => m.id);
      if (!ws.length) { noWorkers.push({ type: x.type, role }); continue; }
      const already = quotas.filter((q) => q.relay_type === x.type && roleOfId[q.mexanik_id] === role).reduce((s, q) => s + q.quantity, 0);
      const rest = x.required - already;
      if (rest <= 0) continue;
      Object.entries(splitEvenly(rest, ws, load)).forEach(([w, n]) => {
        if (!n) return;
        load[w] = (load[w] || 0) + n;
        planned.push({ worker: w, type: x.type, role, add: n, quantity: (existing[`${w}|${x.type}`] || 0) + n });
        existing[`${w}|${x.type}`] = (existing[`${w}|${x.type}`] || 0) + n;
      });
    }
  }
  return { planned, noCard, noWorkers };
}

function CardDistributeModal({ t, mexaniklar, summary, quotas, cardOf, workerName, defaultDue, busy, onClose, onRun }) {
  const [due, setDue] = useState(defaultDue);
  const res = useMemo(() => planByCards(summary, quotas, cardOf, mexaniklar), [summary, quotas, cardOf, mexaniklar]);
  // Bir ishchi bir turni bitta yozuvda olsin (bir nechta lavozim bo'lmaydi, lekin ehtiyot uchun birlashtiramiz)
  const merged = Object.values(res.planned.reduce((acc, p) => {
    const k = `${p.worker}|${p.type}`;
    acc[k] = acc[k] ? { ...acc[k], add: acc[k].add + p.add, quantity: Math.max(acc[k].quantity, p.quantity) } : { ...p };
    return acc;
  }, {}));
  const byWorker = merged.reduce((acc, p) => ({ ...acc, [p.worker]: (acc[p.worker] || 0) + p.add }), {});
  const roles = ['elektromontyor', 'elektromexanik', 'pravaplombir'];
  return (
    <Modal isOpen onClose={onClose} maxWidth="max-w-2xl">
      <div className="glass rounded-2xl p-6 space-y-4">
        <div>
          <h3 className="text-lg font-bold text-white">{t('txk.byCards')}</h3>
          <p className="text-sm text-white/50">{t('txk.byCardsHint')}</p>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-white/60">{t('txk.dueDate')}</label>
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={`${inputCls} w-48`} />
        </div>

        {merged.length === 0 && <p className="rounded-xl bg-white/5 px-4 py-3 text-sm text-white/60">{t('txk.byCardsNothing')}</p>}
        {roles.map((role) => {
          const ws = mexaniklar.filter((m) => m.lavozim === role && byWorker[m.id]);
          if (!ws.length) return null;
          return (
            <div key={role} className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400/80">{t(`txk.role.${role}`)}</p>
              <div className="grid gap-1 sm:grid-cols-2">
                {ws.map((m) => (
                  <div key={m.id} className="flex justify-between rounded-lg bg-white/5 px-3 py-1.5 text-sm">
                    <span className="text-white/85 truncate">{m.name}</span>
                    <span className="font-bold text-amber-400">+{byWorker[m.id]}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}

        {res.noCard.length > 0 && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
            <p className="font-semibold">⚠ {t('txk.byCardsNoCard', res.noCard.length)}</p>
            <p className="mt-1 font-mono text-xs text-amber-200/80 break-words">{res.noCard.join(', ')}</p>
          </div>
        )}
        {res.noWorkers.length > 0 && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            <p className="font-semibold">⚠ {t('txk.byCardsNoWorkers')}</p>
            <p className="mt-1 text-xs">{res.noWorkers.map((x) => `${x.type} → ${t(`txk.role.${x.role}`)}`).join(' · ')}</p>
          </div>
        )}

        <div className="flex justify-end gap-3">
          <button className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
          <button disabled={busy || !merged.length} className={btnPrimary}
            onClick={() => onRun(merged.map((p) => ({ worker: p.worker, type: p.type, quantity: p.quantity })), due)}>
            {busy ? t('common.loading') : t('txk.byCardsApply', merged.reduce((s, p) => s + p.add, 0))}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Tepa kartochkadagi bajarilish aylanasi. */
function HeroRing({ percent, label }) {
  const r = 52; const c = 2 * Math.PI * r;
  return (
    <div className="relative mx-auto h-36 w-36 flex-shrink-0 md:mx-0">
      <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90">
        <circle cx="64" cy="64" r={r} fill="none" stroke="rgba(255,255,255,.22)" strokeWidth="12" />
        <circle cx="64" cy="64" r={r} fill="none" stroke="#fff" strokeWidth="12" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, percent) / 100)} style={{ transition: 'stroke-dashoffset .6s ease' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div><p className="text-3xl font-black leading-none text-white">{percent}%</p><p className="mt-1 text-xs text-white/80">{label}</p></div>
      </div>
    </div>
  );
}

/** Kam ishlatiladigan amallar: qayta tuzish, qoralamaga qaytarish, yopish / qayta ochish. */
function PlanMenu({ t, busy, plan, manual, hasQuotas, includeOverdue, setIncludeOverdue, onRegenerate, onStatus }) {
  const [open, setOpen] = useState(false);
  const item = 'block w-full rounded-lg px-3 py-2 text-left text-sm text-white/80 hover:bg-white/10 disabled:opacity-50';
  return (
    <div className="relative">
      <button disabled={busy} onClick={() => setOpen((v) => !v)} title={t('txk.plan.more')}
        className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm font-black text-white/70 hover:bg-white/10">⋯</button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="glass absolute right-0 z-40 mt-2 w-72 space-y-1 rounded-2xl p-2 shadow-xl">
            {plan.status !== 'closed' && !manual && (
              <div className="rounded-xl bg-white/5 p-2">
                <OverdueToggle t={t} value={includeOverdue} onChange={setIncludeOverdue} compact />
                <button disabled={busy} className={item} title={t('txk.plan.regenerateHint')} onClick={() => { setOpen(false); onRegenerate(); }}>↻ {t('txk.plan.regenerate')}</button>
              </div>
            )}
            {plan.status === 'approved' && !hasQuotas && <button disabled={busy} className={item} onClick={() => { setOpen(false); onStatus('draft'); }}>↩ {t('txk.plan.toDraft')}</button>}
            {plan.status === 'approved' && <button disabled={busy} className={item} onClick={() => { setOpen(false); onStatus('closed', 'txk.plan.closed'); }}>🔒 {t('txk.plan.close')}</button>}
            {plan.status === 'closed' && <button disabled={busy} className={item} onClick={() => { setOpen(false); onStatus('approved'); }}>🔓 {t('txk.plan.reopen')}</button>}
          </div>
        </>
      )}
    </div>
  );
}

/** Reja qatori: "nechtadan nechtasi" chizig'i va holat (boshlanmagan / jarayonda / bajarildi). */
function RowProgress({ t, done, pending, required, mobile }) {
  const pct = required ? Math.min(100, Math.round((done / required) * 100)) : 0;
  const state = required && done >= required ? 'done' : done > 0 || pending > 0 ? 'inProgress' : 'notStarted';
  const tone = { done: ['bg-emerald-500', 'bg-emerald-500/15 text-emerald-400'], inProgress: ['bg-amber-500', 'bg-amber-500/15 text-amber-400'], notStarted: ['bg-red-500', 'bg-red-500/10 text-red-400'] }[state];
  return (
    <div className={`${mobile ? 'flex' : 'hidden sm:flex'} items-center gap-2`}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10"><div className={`h-full rounded-full ${tone[0]}`} style={{ width: `${pct}%` }} /></div>
      <span className="w-12 text-right text-xs font-bold text-white/70">{done}/{required}</span>
      <span className={`hidden whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-bold lg:inline ${tone[1]}`}>{state === 'done' ? '✓ ' : ''}{t(`txk.row.${state}`)}{pending ? ` +${pending}` : ''}</span>
    </div>
  );
}
