// ── Statistika: admin va rahbariyat (kuzatuvchi) uchun ─────────────────────────
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { formatMonth } from '../i18n.js';
import { monthKey } from './api.js';
import { fetchStats, buildStats, iso, SEXES } from './stats.js';
import { exportDailyPDF, exportMonthPDF, exportExcel } from './statsReport.js';
import { inputCls } from './components.jsx';

const card = 'glass rounded-2xl p-5';
const th = 'px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-white/50';
const td = 'px-2 py-2 text-sm text-white/80';
const pctTone = (p) => (p == null ? 'text-white/40' : p >= 90 ? 'text-emerald-400' : p >= 60 ? 'text-amber-400' : 'text-red-400');
const barTone = (p) => (p >= 90 ? 'bg-emerald-500' : p >= 60 ? 'bg-amber-500' : 'bg-red-500');

export default function StatsPage({ t, lang, mexaniklar, token = null, onSessionExpired, onOpenPlan }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sex, setSex] = useState(() => { try { return localStorage.getItem('rc_stats_sex') || 'all'; } catch { return 'all'; } });
  const [day, setDay] = useState(null);
  const [busy, setBusy] = useState('');
  const expiredRef = useRef(onSessionExpired); expiredRef.current = onSessionExpired;

  const load = useCallback(async (year, month) => {
    setLoading(true);
    try {
      const d = await fetchStats(token, year, month);
      setData(d); setError('');
      setDay((cur) => (cur && cur.startsWith(`${d.year}-${String(d.month).padStart(2, '0')}`) ? cur : (d.today?.startsWith(`${d.year}-${String(d.month).padStart(2, '0')}`) ? d.today : null)));
    } catch (e) {
      if (e.txk === 'SESSION_EXPIRED') { expiredRef.current?.(); return; }
      setError(t(`txk.err.${e.txk}`) || String(e.message));
    } finally { setLoading(false); }
  }, [token, t]);

  useEffect(() => { load(null, null); }, [load]);
  // Har 2 daqiqada yangilanadi (kun davomida kuzatish uchun)
  useEffect(() => {
    if (!data) return undefined;
    const id = setInterval(() => load(data.year, data.month), 120000);
    return () => clearInterval(id);
  }, [data, load]);

  const chooseSex = (s) => { setSex(s); try { localStorage.setItem('rc_stats_sex', s); } catch {} };
  const s = useMemo(() => buildStats(data, sex, mexaniklar), [data, sex, mexaniklar]);
  const bySex = useMemo(() => Object.fromEntries(SEXES.map((x) => [x, buildStats(data, x, mexaniklar)])), [data, mexaniklar]);
  const dayISO = day || (s ? iso(s.year, s.month, Math.max(1, s.todayDay || 1)) : null);
  const act = useMemo(() => (s && dayISO ? s.dayActivity(dayISO) : null), [s, dayISO]);
  const sexLabel = (x) => (x === 'all' ? t('st.allSexes') : t(`sex.${x}`));
  const monthName = s ? formatMonth(monthKey(s.year, s.month), lang) : '';

  const runExport = async (kind) => {
    setBusy(kind);
    try {
      const ctx = { t, s, bySex, sexLabel: sexLabel(sex), monthName, dayISO, act };
      if (kind === 'day') await exportDailyPDF(ctx);
      else if (kind === 'month') await exportMonthPDF(ctx);
      else exportExcel(ctx);
    } catch (e) { setError(String(e.message || e)); } finally { setBusy(''); }
  };

  if (loading && !data) return <div className={`${card} text-center text-white/40`}>{t('common.loading')}</div>;
  if (error && !data) return <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</div>;
  if (!s) return null;

  return (
    <div className="space-y-5">
      {/* Sarlavha va filtrlar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-2xl font-black text-white">{t('st.title')}</h2>
          <p className="mt-1 text-sm text-white/50">{monthName} · {sexLabel(sex)}{loading ? ` · ${t('common.loading')}` : ''}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={`${s.year}-${s.month}`} onChange={(e) => { const [y, m] = e.target.value.split('-').map(Number); setDay(null); load(y, m); }} className={`${inputCls} w-auto`}>
            {(data.months?.length ? data.months : [{ year: s.year, month: s.month }]).map((m) => (
              <option key={`${m.year}-${m.month}`} value={`${m.year}-${m.month}`}>{formatMonth(monthKey(m.year, m.month), lang)}</option>
            ))}
          </select>
          <div className="flex rounded-xl bg-white/5 p-1">
            {['all', ...SEXES].map((x) => (
              <button key={x} onClick={() => chooseSex(x)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${sex === x ? 'bg-indigo-500 text-white shadow' : 'text-white/60 hover:text-white'}`}>{sexLabel(x)}</button>
            ))}
          </div>
        </div>
      </div>

      {error && <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</div>}

      {/* Asosiy ko'rsatkichlar */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label={t('st.kpi.required')} value={s.required} />
        <Kpi label={t('st.kpi.done')} value={s.done} sub={`${s.percent}%`} subCls={pctTone(s.percent)} />
        <Kpi label={t('st.kpi.today')} value={s.todayDay ? s.closedByDay[s.todayDay] : '—'} sub={t('st.kpi.todayRepaired', s.todayDay ? s.repairedByDay[s.todayDay] : 0)} />
        <Kpi label={t('st.kpi.waiting')} value={s.waiting.length} subCls={s.waiting.some((w) => w.days >= 3) ? 'text-red-400' : 'text-white/50'}
          sub={s.waiting.some((w) => w.days >= 3) ? t('st.kpi.waitingLong', s.waiting.filter((w) => w.days >= 3).length) : ''} />
        <Kpi label={t('st.kpi.overdue')} value={s.overdueTotal} subCls={s.overdueTotal ? 'text-red-400' : 'text-emerald-400'} sub={s.overdueTotal ? t('st.kpi.overdueSt', s.overdue.length) : '✓'} />
      </div>

      {/* 8. Hisobot */}
      <section className={`${card} flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          <p className="font-bold text-white">📄 {t('st.report.title')}</p>
          <p className="text-xs text-white/50">{t('st.report.hint')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportBtn busy={busy === 'day'} onClick={() => runExport('day')}>{t('st.report.day')}</ExportBtn>
          <ExportBtn busy={busy === 'month'} onClick={() => runExport('month')}>{t('st.report.month')}</ExportBtn>
          <ExportBtn busy={busy === 'xlsx'} onClick={() => runExport('xlsx')} green>{t('st.report.excel')}</ExportBtn>
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* 1. Kunlik */}
        <section className={`${card} space-y-4`}>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-bold text-white">📅 {t('st.day.title')}</h3>
            <input type="date" value={dayISO || ''} min={iso(s.year, s.month, 1)} max={iso(s.year, s.month, s.nDays)}
              onChange={(e) => setDay(e.target.value || null)} className={`${inputCls} w-auto py-1.5`} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Mini label={t('st.day.closed')} value={act?.closed ?? 0} cls="text-emerald-400" />
            <Mini label={t('st.day.repaired')} value={act?.repaired ?? 0} cls="text-sky-400" />
          </div>
          {act?.rows.length ? (
            <table className="w-full">
              <thead><tr><th className={th}>{t('txk.col.worker')}</th><th className={`${th} text-right`}>{t('st.day.repairedS')}</th><th className={`${th} text-right`}>{t('st.day.closedS')}</th></tr></thead>
              <tbody>{act.rows.map((r) => (
                <tr key={r.id} className="border-t border-white/5">
                  <td className={td}>{r.name} <span className="text-[11px] text-white/40">· {t(`txk.role.${r.role || 'pravaplombir'}`)}</span></td>
                  <td className={`${td} text-right font-bold text-sky-400`}>{r.repaired || ''}</td>
                  <td className={`${td} text-right font-bold text-emerald-400`}>{r.closed || ''}</td>
                </tr>))}
              </tbody>
            </table>
          ) : <p className="text-sm text-white/40">{t('st.day.none')}</p>}
          {act?.types.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {act.types.map(([type, n]) => <span key={type} className="rounded-lg bg-white/5 px-2 py-1 font-mono text-xs text-white/70">{type} <b className="text-white">{n}</b></span>)}
            </div>
          )}
          {act?.idle.length > 0 && (
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3">
              <p className="text-xs font-bold text-amber-400">{t('st.day.idle', act.idle.length)}</p>
              <p className="mt-1 text-sm text-white/70">{act.idle.map((w) => w.name).join(', ')}</p>
            </div>
          )}
        </section>

        {/* 2. Plombirda kutayotganlar */}
        <section className={`${card} space-y-3`}>
          <h3 className="text-lg font-bold text-white">⏳ {t('st.wait.title')} <span className="text-white/40">({s.waiting.length})</span></h3>
          <p className="text-xs text-white/50">{t('st.wait.hint')}</p>
          {s.waiting.length ? (
            <div className="max-h-96 overflow-auto">
              <table className="w-full">
                <thead><tr><th className={th}>{t('txk.col.type')}</th><th className={th}>№</th><th className={th}>{t('st.wait.from')}</th><th className={th}>{t('st.wait.to')}</th><th className={`${th} text-right`}>{t('st.wait.days')}</th></tr></thead>
                <tbody>{s.waiting.map((w) => (
                  <tr key={w.id} className="border-t border-white/5">
                    <td className={`${td} font-mono`}>{w.relay_type}</td>
                    <td className={`${td} font-mono text-xs`}>{w.relay_num || '—'}</td>
                    <td className={td}>{w.repairer}</td>
                    <td className={td}>{w.plombir}</td>
                    <td className={`${td} text-right font-bold ${w.days >= 3 ? 'text-red-400' : w.days >= 1 ? 'text-amber-400' : 'text-white/60'}`}>{w.days}</td>
                  </tr>))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm text-emerald-400">✓ {t('st.wait.none')}</p>}
        </section>
      </div>

      {/* 3. Reja grafigi */}
      <section className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-lg font-bold text-white">📈 {t('st.chart.title')}</h3>
          <p className="text-sm text-white/60">
            {t('st.chart.should', s.shouldPercent)} · <b className={pctTone(s.percent)}>{t('st.chart.actual', s.percent)}</b>
            {s.wdToday > 0 && s.todayDay < s.nDays && <> · {t('st.chart.forecast')} <b className={pctTone(s.forecastPercent)}>{s.forecastPercent}%</b></>}
          </p>
        </div>
        <PlanChart s={s} t={t} />
        <p className="text-[11px] text-white/40">{t('st.chart.legend', s.workdaysTotal)}</p>
      </section>

      {/* 4. Ishchilar reytingi */}
      <section className={`${card} space-y-3`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-lg font-bold text-white">🏆 {t('st.rank.title')}</h3>
          {onOpenPlan && <button onClick={onOpenPlan} className="rounded-xl bg-indigo-500/10 px-3 py-1.5 text-xs font-bold text-indigo-400 hover:bg-indigo-500/20">{t('st.rank.toPlan')} →</button>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px]">
            <thead><tr>
              <th className={th}>#</th><th className={th}>{t('txk.col.worker')}</th><th className={th}>{t('st.rank.role')}</th>
              <th className={`${th} text-right`}>{t('txk.stats.given')}</th><th className={`${th} text-right`}>{t('txk.stats.done')}</th>
              <th className={th} style={{ width: '30%' }}>%</th>
            </tr></thead>
            <tbody>{s.workers.map((w, i) => (
              <tr key={w.id} className={`border-t border-white/5 ${w.onLeave ? 'opacity-60' : ''}`}>
                <td className={`${td} text-white/40`}>{i + 1}</td>
                <td className={`${td} font-semibold`}>{w.name}{w.onLeave && <span className="ml-1.5 text-xs" title={t('txk.onLeave')}>🌴</span>}{sex === 'all' && <span className="ml-1.5 text-[10px] text-white/40">{t(`sex.${w.sex}`)}</span>}</td>
                <td className={`${td} text-xs text-white/50`}>{t(`txk.role.${w.role || 'pravaplombir'}`)}</td>
                <td className={`${td} text-right`}>{w.assigned || '—'}</td>
                <td className={`${td} text-right font-bold`}>{w.done || '—'}</td>
                <td className={td}>
                  {w.percent == null ? <span className="text-xs text-white/40">{t('st.rank.noTask')}</span> : (
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-full bg-white/10"><div className={`h-2 rounded-full ${barTone(w.percent)}`} style={{ width: `${w.percent}%` }} /></div>
                      <span className={`w-10 text-right text-xs font-bold ${pctTone(w.percent)}`}>{w.percent}%</span>
                    </div>)}
                </td>
              </tr>))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 5. Sexlar solishtirmasi */}
      <section className="grid gap-5 md:grid-cols-2">
        {SEXES.map((x) => { const b = bySex[x]; if (!b) return null; return (
          <div key={x} className={`${card} space-y-3`}>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-white">🏭 {t(`sex.${x}`)}</h3>
              <span className={`text-2xl font-black ${pctTone(b.percent)}`}>{b.percent}%</span>
            </div>
            <div className="h-2.5 rounded-full bg-white/10"><div className={`h-2.5 rounded-full ${barTone(b.percent)}`} style={{ width: `${b.percent}%` }} /></div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <Mini label={t('st.kpi.required')} value={b.required} />
              <Mini label={t('st.kpi.done')} value={b.done} cls="text-emerald-400" />
              <Mini label={t('st.kpi.waiting')} value={b.waiting.length} cls={b.waiting.length ? 'text-amber-400' : ''} />
              <Mini label={t('st.sex.workers')} value={b.workers.filter((w) => !w.onLeave).length} />
              <Mini label={t('st.sex.onLeave')} value={b.workers.filter((w) => w.onLeave).length} />
              <Mini label={t('st.kpi.overdue')} value={b.overdueTotal} cls={b.overdueTotal ? 'text-red-400' : ''} />
            </div>
            {!b.plans.length && <p className="text-xs text-white/40">{t('st.sex.noPlan')}</p>}
          </div>); })}
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* 6. Keyingi 3 oy */}
        <section className={`${card} space-y-3`}>
          <h3 className="text-lg font-bold text-white">🗓 {t('st.next.title')}</h3>
          <p className="text-xs text-white/50">{t('st.next.hint')}</p>
          {s.forecastMonths.map((m) => <ForecastMonth key={m.month} m={m} t={t} lang={lang} sex={sex} />)}
        </section>

        {/* 7. Muddati o'tganlar */}
        <section className={`${card} space-y-3`}>
          <h3 className="text-lg font-bold text-white">⚠️ {t('st.over.title')} <span className="text-white/40">({s.overdueTotal})</span></h3>
          <p className="text-xs text-white/50">{t('st.over.hint')}</p>
          {s.overdue.length ? (
            <div className="max-h-96 overflow-auto">
              <table className="w-full">
                <thead><tr><th className={th}>{t('common.station')}</th>{sex === 'all' && SEXES.map((x) => <th key={x} className={`${th} text-right`}>{t(`sex.${x}`)}</th>)}<th className={`${th} text-right`}>{t('txk.stats.total')}</th><th className={`${th} text-right`}>{t('st.over.oldest')}</th></tr></thead>
                <tbody>{s.overdue.map((o) => (
                  <tr key={o.station_id} className="border-t border-white/5">
                    <td className={td}>{o.station}</td>
                    {sex === 'all' && SEXES.map((x) => <td key={x} className={`${td} text-right`}>{o.bySex[x] || ''}</td>)}
                    <td className={`${td} text-right font-bold text-red-400`}>{o.count}</td>
                    <td className={`${td} text-right text-xs text-white/50`}>{o.oldest} <span className="text-white/40">({t('st.over.days', o.days)})</span></td>
                  </tr>))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm text-emerald-400">✓ {t('st.over.none')}</p>}
        </section>
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, subCls = 'text-white/50' }) {
  return (
    <div className="glass rounded-2xl p-4">
      <p className="text-xs font-semibold text-white/50">{label}</p>
      <p className="mt-1 text-3xl font-black text-white">{value}</p>
      {sub ? <p className={`mt-0.5 text-xs font-semibold ${subCls}`}>{sub}</p> : null}
    </div>
  );
}
function Mini({ label, value, cls = 'text-white' }) {
  return (
    <div className="rounded-xl bg-white/5 p-2.5">
      <p className={`text-xl font-black ${cls}`}>{value}</p>
      <p className="text-[11px] text-white/50">{label}</p>
    </div>
  );
}
function ExportBtn({ busy, onClick, children, green }) {
  return (
    <button disabled={busy} onClick={onClick}
      className={`rounded-xl px-4 py-2 text-sm font-bold transition disabled:opacity-50 ${green ? 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20' : 'bg-red-500/10 text-red-400 hover:bg-red-500/20'}`}>
      {busy ? '…' : children}
    </button>
  );
}

function ForecastMonth({ m, t, lang, sex }) {
  const [open, setOpen] = useState(false);
  const [y, mo] = m.month.split('-').map(Number);
  return (
    <div className="rounded-xl bg-white/5 p-3">
      <button className="flex w-full items-center justify-between gap-2 text-left" onClick={() => setOpen((v) => !v)}>
        <span className="font-semibold text-white">{formatMonth(monthKey(y, mo), lang)}</span>
        <span className="flex items-center gap-3 text-sm">
          {sex === 'all' && SEXES.map((x) => <span key={x} className="text-white/50">{t(`sex.${x}`)}: <b className="text-white">{m.bySex[x]}</b></span>)}
          <b className="text-lg text-white">{m.total}</b>
          <span className="text-white/40">{open ? '▲' : '▼'}</span>
        </span>
      </button>
      {m.noCard > 0 && <p className="mt-1 text-[11px] text-amber-400">{t('st.next.noCard', m.noCard)}</p>}
      {open && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {m.types.map(([type, n]) => <span key={type} className="rounded-lg bg-white/5 px-2 py-1 font-mono text-xs text-white/70">{type} <b className="text-white">{n}</b></span>)}
        </div>
      )}
    </div>
  );
}

/** Reja va haqiqiy bajarilish chizig'i + kunlik ustunchalar (SVG, kutubxonasiz). */
function PlanChart({ s, t }) {
  const W = 900; const H = 260; const L = 40; const R = 12; const T = 12; const B = 28;
  const maxY = Math.max(1, s.required, ...s.series.map((p) => p.actual || 0));
  const maxBar = Math.max(1, ...s.closedByDay);
  const x = (d) => L + ((d - 0.5) / s.nDays) * (W - L - R);
  const y = (v) => T + (1 - v / maxY) * (H - T - B);
  const bw = Math.max(2, ((W - L - R) / s.nDays) * 0.55);
  const ideal = s.series.map((p) => `${x(p.day)},${y(p.ideal)}`).join(' ');
  const actualPts = s.series.filter((p) => p.actual != null);
  const actual = actualPts.map((p) => `${x(p.day)},${y(p.actual)}`).join(' ');
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxY * f));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={t('st.chart.title')}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="currentColor" className="text-white/10" strokeWidth="1" />
          <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="currentColor" className="text-white/40">{v}</text>
        </g>
      ))}
      {/* Kunlik yopilganlar (pastki ustunchalar) */}
      {s.closedByDay.map((n, d) => (d > 0 && n > 0 ? (
        <rect key={d} x={x(d) - bw / 2} y={H - B - (n / maxBar) * 40} width={bw} height={(n / maxBar) * 40} rx="2" fill="#10b981" opacity="0.35">
          <title>{d}: {n}</title>
        </rect>
      ) : null))}
      <polyline points={ideal} fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="6 5" />
      {actualPts.length > 0 && <polyline points={actual} fill="none" stroke="#6366f1" strokeWidth="3" strokeLinejoin="round" />}
      {actualPts.length > 0 && <circle cx={x(actualPts.at(-1).day)} cy={y(actualPts.at(-1).actual)} r="5" fill="#6366f1" />}
      {s.todayDay > 0 && s.todayDay <= s.nDays && <line x1={x(s.todayDay)} x2={x(s.todayDay)} y1={T} y2={H - B} stroke="#f59e0b" strokeWidth="1" strokeDasharray="3 3" />}
      {s.series.map((p) => (p.day === 1 || p.day % 5 === 0 || p.day === s.nDays ? (
        <text key={p.day} x={x(p.day)} y={H - 8} textAnchor="middle" fontSize="11" fill="currentColor" className="text-white/40">{p.day}</text>
      ) : null))}
    </svg>
  );
}
