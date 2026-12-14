import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { LanguageToggle, ThemeToggle } from '../components';
import { formatMonth } from '../i18n.js';
import { fetchObserverData, monthKey, summarizePlan } from './api.js';
import { TxkStats, WorkerBreakdown, inputCls } from './components.jsx';
import StatsPage from './StatsPage.jsx';
import OverviewPage from './OverviewPage.jsx';

export default function ObserverPage({ lang, cycleLang, theme, toggleTheme, t, auth, relays, mexaniklar, getStationName, handleLogout, onSessionExpired }) {
  const [view, setView] = useState('overview');
  const [planId, setPlanId] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const expiredRef = useRef(onSessionExpired); expiredRef.current = onSessionExpired;
  const tRef = useRef(t); tRef.current = t;

  const load = useCallback(async (id) => {
    setLoading(true);
    try {
      const res = await fetchObserverData(auth.txkToken, id);
      setData(res); setError('');
      setPlanId(res?.plan_id ?? null);
    } catch (e) {
      if (e.txk === 'SESSION_EXPIRED') { expiredRef.current(); return; }
      setError(tRef.current(`txk.err.${e.txk}`) || String(e.message));
    } finally {
      setLoading(false);
    }
  }, [auth.txkToken]);

  useEffect(() => { load(null); }, [load]);

  const summary = useMemo(() => summarizePlan(data?.items || [], data?.quotas || [], data?.jobs || [], undefined, (id) => mexaniklar.find((m) => m.id === id)?.lavozim || null), [data, mexaniklar]);
  const workerName = useCallback((id) => mexaniklar.find((m) => m.id === id)?.name || id, [mexaniklar]);
  const plan = data?.plans?.find((p) => p.id === planId);

  return (
    <div className="bg-slate-950 text-slate-100 min-h-screen font-sans transition-colors duration-300">
      <div className="relative flex items-center justify-between gap-3 px-4 py-4 lg:px-6 glass border-b border-white/5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl brand-grad">
            <span className="text-lg font-black text-white">R</span>
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold tracking-widest text-white">RELE CONTROL</h1>
            <p className="text-[10px] text-white/40 truncate">{t('txk.o.title')} · {auth.name}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <LanguageToggle lang={lang} onCycle={cycleLang} />
          <ThemeToggle theme={theme} onToggle={toggleTheme} t={t} />
          <button onClick={handleLogout} className="rounded-xl bg-white/5 px-4 py-2.5 text-xs font-semibold text-white/50 transition hover:bg-red-500/10 hover:text-red-400">
            {t('sidebar.logout')}
          </button>
        </div>
      </div>

      <main className="relative max-w-6xl mx-auto px-4 py-6 lg:px-6 space-y-5">
        <div className="flex w-fit max-w-full overflow-x-auto rounded-xl bg-white/5 p-1">
          {[['overview', t('ov.tab')], ['stats', t('nav.stats')], ['plan', t('nav.planGrafik')]].map(([k, label]) => (
            <button key={k} onClick={() => setView(k)}
              className={`whitespace-nowrap rounded-lg px-3 sm:px-4 py-2 text-sm font-bold transition ${view === k ? 'bg-indigo-500 text-white shadow' : 'text-white/60 hover:text-white'}`}>{label}</button>
          ))}
        </div>
        {view === 'overview' ? (
          <OverviewPage t={t} token={auth.txkToken} onSessionExpired={onSessionExpired} />
        ) : view === 'stats' ? (
          <StatsPage t={t} lang={lang} mexaniklar={mexaniklar} token={auth.txkToken} onSessionExpired={onSessionExpired} />
        ) : (<>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-2xl font-black text-white">{t('nav.planGrafik')}</h2>
            <p className="text-sm text-white/40 mt-1">{t('txk.o.subtitle')}</p>
          </div>
          {data?.plans?.length > 0 && (
            <select value={planId || ''} onChange={(e) => load(Number(e.target.value))} className={`${inputCls} sm:w-64`}>
              {data.plans.map((p) => (
                <option key={p.id} value={p.id}>{formatMonth(monthKey(p.year, p.month), lang)} — {t(`txk.plan.${p.status}`)}</option>
              ))}
            </select>
          )}
        </div>

        {error && <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3 text-sm text-red-400">{error}</div>}
        {loading && !data ? (
          <div className="glass rounded-2xl p-12 text-center text-white/40">{t('common.loading')}</div>
        ) : !plan ? (
          <div className="glass rounded-2xl p-12 text-center text-white/40">{t('txk.o.noPlans')}</div>
        ) : (
          <div className="space-y-5">
            <TxkStats t={t} summary={summary} getStationName={getStationName} getWorkerName={workerName} />
            <h3 className="text-lg font-bold text-white">{t('txk.tab.workers')}</h3>
            <WorkerBreakdown t={t} summary={summary} getWorkerName={workerName} getRole={(id) => mexaniklar.find((m) => m.id === id)?.lavozim} />
          </div>
        )}
        </>)}
      </main>
    </div>
  );
}
