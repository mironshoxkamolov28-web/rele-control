// ── Umumiy holat (rahbariyat): jami relelar, muddati yaqin / o'tgan — stansiyalar bo'yicha ──
// Manba: txk_overview_data RPC. Faqat ko'rish.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabase.js';
import { errorCode } from './api.js';
import { inputCls } from './components.jsx';

async function fetchOverview(token) {
  const { data, error } = await supabase.rpc('txk_overview_data', { p_token: token || null });
  if (error) throw Object.assign(new Error(error.message), { code: error.code, txk: errorCode(error) });
  return data;
}

const fmt = (n) => Number(n || 0).toLocaleString('ru-RU');
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const fmtDate = (d) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '—');

export default function OverviewPage({ t, token, onSessionExpired }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState('');
  const expiredRef = useRef(onSessionExpired); expiredRef.current = onSessionExpired;

  const load = useCallback(async () => {
    try { setData(await fetchOverview(token)); setError(''); }
    catch (e) {
      if (e.txk === 'SESSION_EXPIRED') { expiredRef.current?.(); return; }
      setError(t(`txk.err.${e.txk}`) || String(e.message));
    }
  }, [token, t]);

  useEffect(() => { load(); const id = setInterval(load, 120000); return () => clearInterval(id); }, [load]);

  const totals = useMemo(() => {
    const S = data?.stations || [];
    const sum = (k, f = () => true) => S.filter(f).reduce((a, s) => a + s[k], 0);
    const total = sum('total'), reserve = sum('total', (s) => s.reserve), yellow = sum('yellow'), red = sum('red');
    return { total, reserve, yellow, red, ok: total - reserve - yellow - red };
  }, [data]);

  const stations = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return (data?.stations || [])
      .filter((s) => !qq || s.name.toLowerCase().includes(qq))
      .sort((a, b) => (a.reserve - b.reserve) || (b.red - a.red) || (b.yellow - a.yellow) || a.name.localeCompare(b.name));
  }, [data, q]);

  const relaysOf = useCallback((id) => (data?.relays || []).filter((r) => r.station_id === id), [data]);

  if (error) return <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3 text-sm text-red-400">{error}</div>;
  if (!data) return <div className="glass rounded-2xl p-12 text-center text-white/40">{t('common.loading')}</div>;

  const tiles = [
    { k: 'total', label: t('ov.total'), v: totals.total, sub: t('ov.reserveNote', fmt(totals.reserve)), cls: 'text-white', bar: 'bg-indigo-500' },
    { k: 'ok', label: t('ov.ok'), v: totals.ok, sub: t('ov.okSub'), cls: 'text-emerald-400', bar: 'bg-emerald-500' },
    { k: 'yellow', label: t('ov.yellow'), v: totals.yellow, sub: t('ov.yellowSub'), cls: 'text-amber-400', bar: 'bg-amber-500' },
    { k: 'red', label: t('ov.red'), v: totals.red, sub: t('ov.redSub'), cls: 'text-red-400', bar: 'bg-red-500' },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-black text-white">{t('ov.title')}</h2>
        <p className="text-sm text-white/40 mt-1">{t('ov.subtitle', fmtDate(data.today))}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((x) => (
          <div key={x.k} className="glass relative overflow-hidden rounded-2xl p-4 sm:p-5">
            <span className={`absolute inset-x-0 top-0 h-1 ${x.bar}`} />
            <p className="text-xs font-semibold text-white/50">{x.label}</p>
            <p className={`mt-1 text-3xl sm:text-4xl font-black tabular-nums ${x.cls}`}>{fmt(x.v)}</p>
            <p className="mt-1 text-[11px] text-white/40">{x.sub}</p>
          </div>
        ))}
      </div>

      <div className="glass rounded-2xl p-3 sm:p-5 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-lg font-bold text-white">{t('ov.byStation')}</h3>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('ov.search')} className={`${inputCls} sm:w-64`} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-white/40">
                <th className="py-2 pr-2 font-medium">{t('common.station')}</th>
                <th className="py-2 px-2 font-medium text-right">{t('ov.colTotal')}</th>
                <th className="py-2 px-2 font-medium text-right">🟡 {t('ov.colYellow')}</th>
                <th className="py-2 pl-2 font-medium text-right">🔴 {t('ov.colRed')}</th>
              </tr>
            </thead>
            <tbody>
              {stations.map((s) => {
                const has = !s.reserve && (s.yellow || s.red);
                const isOpen = open === s.id;
                return (
                  <Fragment key={s.id}>
                    <tr onClick={() => has && setOpen(isOpen ? null : s.id)}
                      className={`border-t border-white/5 ${has ? 'cursor-pointer hover:bg-indigo-500/[0.07]' : ''} ${isOpen ? 'bg-indigo-500/[0.07]' : ''}`}>
                      <td className="py-2.5 pr-2 font-semibold text-white">
                        {has ? <span className={`mr-1.5 inline-block text-white/40 transition-transform ${isOpen ? 'rotate-90' : ''}`}>›</span> : <span className="mr-1.5 inline-block w-[0.5em]" />}
                        {s.name}
                        {s.reserve && <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white/50">{t('ov.reserve')}</span>}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold tabular-nums text-white">{fmt(s.total)}</td>
                      <td className={`py-2.5 px-2 text-right font-bold tabular-nums ${s.reserve ? 'text-white/25' : s.yellow ? 'text-amber-400' : 'text-white/25'}`}>{s.reserve ? '—' : s.yellow || '·'}</td>
                      <td className={`py-2.5 pl-2 text-right font-bold tabular-nums ${s.reserve ? 'text-white/25' : s.red ? 'text-red-400' : 'text-white/25'}`}>{s.reserve ? '—' : s.red || '·'}</td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={4} className="pb-3">
                          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2 sm:p-3">
                            <table className="w-full text-xs sm:text-sm">
                              <thead>
                                <tr className="text-left text-[10px] uppercase tracking-wider text-white/40">
                                  <th className="py-1.5 pr-2 font-medium">{t('ov.colRelay')}</th>
                                  <th className="py-1.5 px-2 font-medium">{t('ov.colNum')}</th>
                                  <th className="py-1.5 px-2 font-medium hidden sm:table-cell">{t('ov.colStativ')}</th>
                                  <th className="py-1.5 px-2 font-medium text-right">{t('ov.colDate')}</th>
                                  <th className="py-1.5 pl-2 font-medium text-right">{t('ov.colStatus')}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {relaysOf(s.id).map((r) => {
                                  const d = daysBetween(data.today, r.next_check);
                                  return (
                                    <tr key={r.id} className="border-t border-white/5">
                                      <td className="py-1.5 pr-2 font-mono font-semibold text-white/85 break-all">{r.name}</td>
                                      <td className="py-1.5 px-2 font-mono text-white/70">{r.num || '—'}</td>
                                      <td className="py-1.5 px-2 text-white/60 hidden sm:table-cell">{r.stativ || '—'}</td>
                                      <td className="py-1.5 px-2 text-right whitespace-nowrap text-white/70">{fmtDate(r.next_check)}</td>
                                      <td className="py-1.5 pl-2 text-right whitespace-nowrap">
                                        <span className={`rounded-full px-2 py-0.5 text-[10px] sm:text-[11px] font-bold ${r.status === 'red' ? 'bg-red-500/15 text-red-400' : 'bg-amber-500/15 text-amber-400'}`}>
                                          {r.status === 'red' ? t('relays.daysOver', -d) : t('relays.daysLeft', d)}
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
